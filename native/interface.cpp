// HTML/CSS presentation for the native client. The main process supplies a
// private, unlinked image file on descriptor 3 and a single loopback page.
// The helper never receives a map socket, a graphics handle or an audio device.
#include <glib-unix.h>
#include <gtk/gtk.h>
#ifdef GDK_WINDOWING_WAYLAND
#include <gdk/gdkwayland.h>
#endif
#include <sys/mman.h>
#include <unistd.h>
#include <webkit2/webkit2.h>

#include <algorithm>
#include <clocale>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

namespace {
constexpr int side = 8192;
constexpr size_t capacity = size_t(side) * side * 4;
GtkWidget* window{};
WebKitWebView* view{};
unsigned char* target{};
bool changed = false, busy = false, scheduled = false;
unsigned sequence = 0;
int lastWidth{}, lastHeight{}, firstRow = side, endRow{};
guint buttons = 0;

void send(const char* text) {
  std::puts(text);
  std::fflush(stdout);
}

// Only one completed surface can be pending. Coalesce damage until Vulkan
// has picked up the last one. Layout and painting never stall a game frame.
gboolean publish(gpointer) {
  scheduled = false;
  if (!changed || busy) return G_SOURCE_REMOVE;
  auto* surface = gtk_offscreen_window_get_surface(GTK_OFFSCREEN_WINDOW(window));
  if (!surface) return G_SOURCE_REMOVE;
  int width = gtk_widget_get_allocated_width(window);
  int height = gtk_widget_get_allocated_height(window);
  if (width < 2 || height < 2 || width > side || height > side) return G_SOURCE_REMOVE;
  // Keep the previous image in the shared file. Most HUD damage is just
  // a few lines of text. Copy a contiguous band so Node can pick it up
  // with one read even if several controls changed on the same frame.
  const bool same = width == lastWidth && height == lastHeight;
  if (!same || firstRow >= endRow || endRow > height) {
    firstRow = 0;
    endRow = height;
  }
  const int stride = width * 4;
  if (cairo_surface_get_type(surface) == CAIRO_SURFACE_TYPE_IMAGE &&
      cairo_image_surface_get_format(surface) == CAIRO_FORMAT_ARGB32 &&
      cairo_image_surface_get_width(surface) == width && cairo_image_surface_get_height(surface) == height &&
      cairo_image_surface_get_stride(surface) == stride) {
    cairo_surface_flush(surface);
    const auto* src = cairo_image_surface_get_data(surface);
    // An accelerated WebKit compositor may invalidate the whole viewport
    // for one updated label. Skip unmodified rows at both ends.
    if (same) {
      auto clean = [&](int row) {
        return !std::memcmp(src + row * stride, target + row * stride, stride);
      };
      while (firstRow < endRow && clean(firstRow)) ++firstRow;
      while (firstRow < endRow && clean(endRow - 1)) --endRow;
      if (firstRow == endRow) {
        firstRow = side;
        endRow = 0;
        changed = false;
        return G_SOURCE_REMOVE;
      }
    }
    std::memcpy(target + firstRow * stride, src + firstRow * stride, (endRow - firstRow) * stride);
  } else {
    auto* buffer = cairo_image_surface_create_for_data(target, CAIRO_FORMAT_ARGB32, width, height, stride);
    cairo_t* ctx = cairo_create(buffer);
    cairo_set_operator(ctx, CAIRO_OPERATOR_SOURCE);
    cairo_set_source_surface(ctx, surface, 0, 0);
    cairo_rectangle(ctx, 0, firstRow, width, endRow - firstRow);
    cairo_fill(ctx);
    cairo_destroy(ctx);
    cairo_surface_flush(buffer);
    cairo_surface_destroy(buffer);
  }
  changed = false;
  busy = true;
  std::printf("{\"type\":\"surface\",\"width\":%d,\"height\":%d,\"serial\":%u,"
              "\"firstRow\":%d,\"endRow\":%d}\n",
              width, height, ++sequence, firstRow, endRow);
  lastWidth = width;
  lastHeight = height;
  firstRow = side;
  endRow = 0;
  std::fflush(stdout);
  return G_SOURCE_REMOVE;
}
// This surface never goes to the desktop. Keep its ARGB pixels directly
// addressable so each change does not require fetching an X server pixmap.
cairo_surface_t* image(GdkWindow*, int width, int height, void*) {
  if (width < 1 || height < 1 || width > side || height > side) return nullptr;
  return cairo_image_surface_create(CAIRO_FORMAT_ARGB32, width, height);
}
void schedule() {
  if (!scheduled && !busy && changed) {
    scheduled = true;
    g_idle_add_full(G_PRIORITY_HIGH_IDLE + 42, publish, nullptr, nullptr);
  }
}
gboolean damage(GtkWidget*, GdkEventExpose* event, gpointer) {
  const auto& area = event->area;
  firstRow = std::min(firstRow, std::max(area.y, 0));
  endRow = std::max(endRow, area.y + area.height);
  changed = true;
  schedule();
  return FALSE;
}
void received(WebKitUserContentManager*, WebKitJavascriptResult* raw, gpointer) {
  auto* data = webkit_javascript_result_get_js_value(raw);
  if (!jsc_value_is_string(data)) return;
  auto* text = jsc_value_to_string(data);
  if (text && !std::strchr(text, '\n')) send(text);
  g_free(text);
}
void js(const char* json) {
  GVariantDict params;
  g_variant_dict_init(&params, nullptr);
  g_variant_dict_insert(&params, "data", "s", json);
  GVariant* args = g_variant_ref_sink(g_variant_dict_end(&params));
  webkit_web_view_call_async_javascript_function(view, "window.onNativePacket(JSON.parse(data))", -1, args,
                                                 nullptr, nullptr, nullptr, nullptr, nullptr);
  g_variant_unref(args);
}
GdkEvent* event(GdkEventType type, bool keyboard = false) {
  auto* widget = GTK_WIDGET(view);
  auto* e = gdk_event_new(type);
  e->any.window = GDK_WINDOW(g_object_ref(gtk_widget_get_window(widget)));
  e->any.send_event = TRUE;
  auto* seat = gdk_display_get_default_seat(gtk_widget_get_display(widget));
  gdk_event_set_device(e, keyboard ? gdk_seat_get_keyboard(seat) : gdk_seat_get_pointer(seat));
  return e;
}
void deliver(GdkEvent* e) {
  gtk_widget_event(GTK_WIDGET(view), e);
  gdk_event_free(e);
}
guint stamp() { return guint(g_get_monotonic_time() / 1000); }
void focus(bool in) {
  if (in) gtk_widget_grab_focus(GTK_WIDGET(view));
  auto* e = event(GDK_FOCUS_CHANGE, true);
  e->focus_change.in = in;
  deliver(e);
}
void pointer(char action, double x, double y, int button) {
  // Resolve window fractions at dispatch. WebKit can still have the old
  // allocation when input arrives between a fullscreen switch and a paint.
  x *= gtk_widget_get_allocated_width(GTK_WIDGET(view));
  y *= gtk_widget_get_allocated_height(GTK_WIDGET(view));
  if (action == 'M') {
    auto* e = event(GDK_MOTION_NOTIFY);
    auto& m = e->motion;
    m.time = stamp();
    m.x = m.x_root = x;
    m.y = m.y_root = y;
    m.state = buttons;
    deliver(e);
  } else if (button >= 1 && button <= 5) {
    const bool down = action == 'P';
    if (down) focus(true);
    auto* e = event(down ? GDK_BUTTON_PRESS : GDK_BUTTON_RELEASE);
    auto& b = e->button;
    b.time = stamp();
    b.x = b.x_root = x;
    b.y = b.y_root = y;
    b.state = buttons;
    b.button = button;
    if (down)
      buttons |= 128u << button;
    else
      buttons &= ~(128u << button);
    deliver(e);
  }
}
void key(bool pressed, const char* name, unsigned modifiers) {
  auto display = gtk_widget_get_display(GTK_WIDGET(view));
  auto map = gdk_keymap_get_for_display(display);
  guint value = name[0] && !name[1] ? guint(name[0]) : gdk_keyval_from_name(name);
  if (!value || value == GDK_KEY_VoidSymbol) return;
  GdkKeymapKey* entries = nullptr;
  int n = 0;
  if (!gdk_keymap_get_entries_for_keyval(map, value, &entries, &n)) return;
  auto* e = event(pressed ? GDK_KEY_PRESS : GDK_KEY_RELEASE, true);
  auto& k = e->key;
  k.time = stamp();
  // SDL sends the base key and modifiers separately. GDK returns every
  // keyboard layout in hardware order, so Shift+7 on another layout can
  // precede the dedicated slash key. Match the base key before applying Shift.
  const auto* base = std::min_element(entries, entries + n, [](const auto& a, const auto& b) {
    return a.level != b.level ? a.level < b.level : a.group < b.group;
  });
  k.hardware_keycode = base->keycode;
  k.group = base->group;
  k.state = modifiers | buttons;
  if (!gdk_keymap_translate_keyboard_state(map, k.hardware_keycode, GdkModifierType(k.state), k.group,
                                           &k.keyval, nullptr, nullptr, nullptr))
    k.keyval = value;
  auto c = gdk_keyval_to_unicode(k.keyval);
  if (c) {
    char encoded[8]{};
    k.length = g_unichar_to_utf8(c, encoded);
    k.string = g_strdup(encoded);
  } else
    k.string = g_strdup("");
  g_free(entries);
  deliver(e);
}
void dispatch(char* line) {
  int a = 0, b = 0;
  double x = 0, y = 0;
  char name[80]{};
  switch (line[0]) {
    case 'J':
      js(line + 1);
      break;
    case 'A':
      busy = false;
      schedule();
      break;
    case 'M':
    case 'P':
    case 'R':
      if (std::sscanf(line + 1, "%lf %lf %d", &x, &y, &a) >= 2) pointer(line[0], x, y, a);
      break;
    case 'K':
    case 'U':
      if (std::sscanf(line + 1, "%79s %d", name, &b) == 2) key(line[0] == 'K', name, b);
      break;
    case 'F':
      focus(line[1] == '1');
      buttons = 0;
      break;
    case 'V':
      if (std::sscanf(line + 1, "%d %d %lf", &a, &b, &x) == 3 && a > 0 && b > 0 && a <= side && b <= side &&
          x >= 1 && x <= 10) {
        webkit_web_view_set_zoom_level(view, x);
        lastWidth = lastHeight = 0;
        // GtkOffscreenWindow retains its initial default as a minimum. A
        // smaller request alone can leave the old layout stretched to fit.
        gtk_window_set_default_size(GTK_WINDOW(window), a, b);
        gtk_widget_set_size_request(GTK_WIDGET(view), a, b);
        gtk_window_resize(GTK_WINDOW(window), a, b);
      }
      break;
    case 'X':
      gtk_main_quit();
      break;
  }
}
gboolean input(GIOChannel* pipe, GIOCondition flags, gpointer) {
  while (true) {
    gchar* line = nullptr;
    auto status = g_io_channel_read_line(pipe, &line, nullptr, nullptr, nullptr);
    if (status == G_IO_STATUS_AGAIN) break;
    if (status != G_IO_STATUS_NORMAL) {
      gtk_main_quit();
      return G_SOURCE_REMOVE;
    }
    dispatch(line);
    g_free(line);
  }
  if (flags & (G_IO_HUP | G_IO_ERR | G_IO_NVAL)) {
    gtk_main_quit();
    return G_SOURCE_REMOVE;
  }
  return G_SOURCE_CONTINUE;
}
gboolean noMenu() { return TRUE; }
void crashed() {
  send("{\"type\":\"terminated\"}");
  gtk_main_quit();
}
WebKitHardwareAccelerationPolicy menuPolicy(int width, int height) {
#ifdef GDK_WINDOWING_WAYLAND
  // GtkOffscreenWindow has no Wayland GL surface. Requesting compositing
  // can abort WebKit before the first menu frame reaches Vulkan.
  if (GDK_IS_WAYLAND_DISPLAY(gdk_display_get_default()))
    return WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER;
#endif
  // On small surfaces, repainting text directly beats compositor readback.
  const char* overrideMode = g_getenv("BEEZERS_SOFTWARE_UI");
  const bool software = overrideMode ? g_strcmp0(overrideMode, "1") == 0 : width * height <= 1600 * 900;
  return software ? WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER
                  : WEBKIT_HARDWARE_ACCELERATION_POLICY_ON_DEMAND;
}
}  // namespace

int main(int argc, char** argv) {
  if (argc == 2 && !g_strcmp0(argv[1], "--issue-dialog")) {
    const char* text = g_getenv("BEEZERS_DIALOG_TEXT");
    const char* action = g_getenv("BEEZERS_DIALOG_ACTION");
    if (!text || !gtk_init_check(nullptr, nullptr)) return 4;
    auto* dialog = gtk_message_dialog_new(nullptr, GTK_DIALOG_MODAL, GTK_MESSAGE_INFO,
                                          GTK_BUTTONS_CLOSE, "%s", text);
    gtk_window_set_title(GTK_WINDOW(dialog), "Beezers");
    if (action && *action) gtk_dialog_add_button(GTK_DIALOG(dialog), action, GTK_RESPONSE_ACCEPT);
    gtk_dialog_set_default_response(GTK_DIALOG(dialog), GTK_RESPONSE_CLOSE);
    const int choice = gtk_dialog_run(GTK_DIALOG(dialog));
    gtk_widget_destroy(dialog);
    return choice == GTK_RESPONSE_ACCEPT ? 42 : 0;
  }
  if (argc != 5 || !g_str_has_prefix(argv[1], "http://127.0.0.1:")) return 2;
  int width = std::clamp(std::atoi(argv[2]), 1, side), height = std::clamp(std::atoi(argv[3]), 1, side);
  target = static_cast<unsigned char*>(mmap(nullptr, capacity, PROT_READ | PROT_WRITE, MAP_SHARED, 3, 0));
  if (target == MAP_FAILED) return 3;
  close(3);
  if (!gtk_init_check(nullptr, nullptr)) return 4;
  // GTK selects the desktop locale. The input pipe always uses a decimal point.
  std::setlocale(LC_NUMERIC, "C");
  auto* context = webkit_web_context_new_ephemeral();
  webkit_web_context_set_sandbox_enabled(context, TRUE);
  view = WEBKIT_WEB_VIEW(webkit_web_view_new_with_context(context));
  g_object_unref(context);
  auto* options = webkit_web_view_get_settings(view);
  webkit_settings_set_hardware_acceleration_policy(options, menuPolicy(width, height));
  webkit_settings_set_enable_webgl(options, FALSE);
  webkit_settings_set_enable_page_cache(options, FALSE);
  webkit_settings_set_enable_write_console_messages_to_stdout(options, FALSE);
  webkit_settings_set_enable_developer_extras(options, FALSE);
  auto* hub = webkit_web_view_get_user_content_manager(view);
  g_signal_connect(hub, "script-message-received::beezers", G_CALLBACK(received), nullptr);
  webkit_user_content_manager_register_script_message_handler(hub, "beezers");
  g_signal_connect(view, "web-process-terminated", G_CALLBACK(crashed), nullptr);
  g_signal_connect(view, "context-menu", G_CALLBACK(noMenu), nullptr);
  GdkRGBA clear{};
  webkit_web_view_set_background_color(view, &clear);
  window = gtk_offscreen_window_new();
  gtk_widget_set_app_paintable(window, TRUE);
  gtk_window_set_default_size(GTK_WINDOW(window), width, height);
  gtk_widget_set_size_request(GTK_WIDGET(view), width, height);
  gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(view));
  g_signal_connect(window, "damage-event", G_CALLBACK(damage), nullptr);
  gtk_widget_realize(window);
  g_signal_connect(gtk_widget_get_window(window), "create-surface", G_CALLBACK(image), nullptr);
  gtk_widget_show_all(window);
  // WebKit can cache the monitor scale before GTK assigns this view to
  // the offscreen window. Re-read the realized widget's actual scale once,
  // before the first load, so fractional Wayland scaling doesn't double
  // the backing width and height of an already sized panel.
  g_object_notify(G_OBJECT(view), "scale-factor");
  focus(true);
  auto* pipe = g_io_channel_unix_new(0);
  g_io_channel_set_encoding(pipe, nullptr, nullptr);
  g_io_channel_set_flags(pipe, GIOFlags(g_io_channel_get_flags(pipe) | G_IO_FLAG_NONBLOCK), nullptr);
  g_io_add_watch(pipe, GIOCondition(G_IO_IN | G_IO_HUP | G_IO_ERR), input, nullptr);
  webkit_web_view_set_zoom_level(view, std::atof(argv[4]));
  webkit_web_view_load_uri(view, argv[1]);
  gtk_main();
  g_io_channel_unref(pipe);
  gtk_widget_destroy(window);
  munmap(target, capacity);
  return 0;
}
