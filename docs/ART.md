# Beezers art direction

The seven arenas share a stone fort architecture and four high-contrast liveries. A cooler shadow against warm stone makes an opening, the top of a ramp and the edge of a roof easier to read while driving. A small number of brass details link the tank trim, direction markings and menu lettering. Cinzel is the display face. Barlow and Barlow Condensed handle controls, instruments and vehicle numbers. The [crest](../public/crest.svg) and [wordmark](../public/beezers.svg) are local SVGs.

## Models and scene

The vehicles are 3D models formed from [editable parts](../content/models/) with stacked cross sections, sloped panels, segmented skirts, moving wheels and articulated tread links. [The builder](../src/client/render/tank.ts) also creates the meshes for the independent GLB exports. Team colors and badges are selected separately from the model. Each has a distinct silhouette without a face or oversized facial features.

The [sky](../src/client/render/sky.ts) samples original environment paintings by view direction. Ground, ramp surfaces, walls, battlements, trees, pennants and tanks are actual geometry. The lobby and matches use live lighting and shadows. The lower quality setting drops dynamic shadows and caps pixel count. [Materials](../src/client/render/masonry.ts), [ground](../src/client/render/ground.ts) and [vegetation](../src/client/render/landscape.ts) supply scale and detail. The interactive garage loads independent animated GLBs, so it can also be reviewed offline.

The running gear uses a procedurally generated set of finish maps for rubber pads, metal pins and dirt. The tread impressions are generated as the tank moves. The fire and smoke use an original [baked flow field](../scripts/pyro/flow.cpp), procedural detail and live depth tests. See [rendering](GRAPHICS.md#how-a-fireball-develops) for the bake, references and fallback path. The comparison page pairs frames rendered directly from the game. Its [earlier captures](images/earlier/) include the prior particle, glazing and tread treatments.

## Panoramas

Each arena uses five new landscape paintings. The [prompts and references](sky-prompts.json) list them in their order around the horizon. Reference paths are relative to `artifacts/art/`. Each view covers about 87 degrees and overlaps the next one. The names identify the sequence. Their centers are 72 degrees apart, starting at the map's configured heading.

| Arena | Source prefix | Full panorama | Smaller panorama |
| --- | --- | --- | --- |
| Windward Isle | `wind` | [coast 8K](../public/art/sky/coast-8k.webp) | [coast 4K](../public/art/sky/coast-4k.webp) |
| Frostfall | `ice` | [alpine 8K](../public/art/sky/alpine-8k.webp) | [alpine 4K](../public/art/sky/alpine-4k.webp) |
| Red Rock Ridge | `red` | [mesa 8K](../public/art/sky/mesa-8k.webp) | [mesa 4K](../public/art/sky/mesa-4k.webp) |
| Petal Plaza | `petal` | [blossom 8K](../public/art/sky/blossom-8k.webp) | [blossom 4K](../public/art/sky/blossom-4k.webp) |

The [texture builder](../scripts/skies.ts) levels the horizon of each 1,983 × 793 input and chooses a path of low color and edge disagreement through each overlap. Fine detail changes over a short distance. Broad differences in sky brightness blend more gradually. The last and first pictures meet the same way. The texture wraps through the center of the first painting. The [sky renderer](GRAPHICS.md#continuous-skies) uses the same directions for windows, the environment probe and the view from the cockpit.

The shipped WebPs are ready to use. To rebuild them, extract the `artifacts` folder from `Beezers-sky-art.zip` into the source root, beside `scripts`. Run `npm ci` and `npm run skies` with FFmpeg and libwebp available. The builder reads `artifacts/art/sky/<prefix>-<view>.png` for each of `north`, `east`, `south`, `west` and `ridge`. Use `npm run skies -- coast` to pack one sky. `SKY_INPUT` and `SKY_OUTPUT` select different directories. Run `GPU=1 npm run test:skies` with Playwright Chromium to check wrap behavior on a hardware renderer.

## Earlier paintings and surface texture prompts

All ten images below were made with the built-in image generation tool. The original PNGs are in `artifacts/art/` in the working project. The shipping assets below are WebP encodes of the same images. Ivy has transparency. The [audio credits](../public/sounds/NOTICE.txt) cover the BZFlag recordings and original Beezers effects. See [bundled sound](HOSTING.md#bundled-sound) for packaging.

### Highland valley, garage and Windward Isle

[highlands.webp](../public/art/highlands.webp)

```text
Use case: stylized-concept
Asset type: widescreen background matte for a beautiful 3D game title screen. Wide landscape 16:9, high resolution.
Primary request: panoramic sunlit view across a vast green mountain valley from the very edge of a high overlook. An elegant grounded painterly fantasy adventure game landscape with rich plein-air color and the precision of a Japanese animation background painter. It should almost look like a screenshot of an exquisite modern real-time open world. Natural proportions, nuanced light and atmosphere, believable stone and vegetation. No characters, no foreground objects, no text or logo.
Composition: low eye-level looking straight out across the valley, the distant horizon 44 percent down from top. Layered, blue-green alpine mountains, graceful snow-touched distant peaks partly lost in mist, a high spectacular slender headland at the right around 82% from left with a small weathered pale limestone citadel and a few cypress silhouettes crowning it, a slender sunlit waterfall down from the headland. Winding turquoise lake and river pass through the lower half of the picture. Scattered smaller hamlets, ancient aqueduct across distant hills, golden grass patches, olive-green and jade copses, a few tiny bird silhouettes. Wide open central space. There must be no cliff or ground in the immediate foreground, no framing objects close to camera. The lower 40% will be overlaid by a live 3D scene. Left 32% will be behind a menu. Keep the upper center mostly clear vivid azure sky with thin streaks and some huge natural white atmospheric painterly cumulus, pearl highlights, pale cool blue shadows. 
Lighting: warm late-morning sunlight from high left. Bold contrasts of sunlight and cool deep shaded ravines. Vivid, luminous but sophisticated teals, warm greens and golden stone. Restrained hand-painted brush texture. Some fine details in mountains and clouds. 
Avoid: illustration outlines, plastic, toy, cartoon or exaggerated shapes, oversized trees, sci-fi, floating islands, balloons, blimps, vehicles, towers dominating the center, text, badges, symbols, user interface, haze over whole picture, logos, border, frame, vignette, bloom.
```

### Frostfall

[summit.webp](../public/art/summit.webp)

```text
Use case: stylized-concept
Asset type: a very wide 2:1 panoramic environment matte for the 3D background of a premium fantasy adventure game, high resolution. Full bleed landscape.
Primary request: a stunning sunlit vista. A soaring range of snow-covered Alpine peaks above a valley of glacial turquoise water, larch and fir forests. A jagged ridge of unusually beautiful pale granite peaks with intricate blue shadowed gullies and white snow, gentle blue light on the ice, crystal-clear winter ultramarine sky. Two tall slender gothic campaniles and a tiny pale stone town on a narrow hill under the mountains far to the left, a delicate bridge over the snow-filled valley on the right, snow dappled slopes and scattered dark firs middle distance, crisp afternoon sun.
Composition: looking horizontally into the far distance from a camera at a high overlook, with nothing in the immediate foreground. Wide panoramic horizontal landscape with clean clear atmosphere. The horizon is 57 percent down from the top. Large areas of clear luminous, saturated sky at top, streaks of fine white clouds and beautiful painterly cumulus with pearl highlights and colored shadows. A few tiny birds for scale. Majestic landscape fills the space between 35% and 68% down so the landmarks are visible over the playable 3D foreground which covers lower 40%. There should be interesting details and natural variation across the entire composition including the sides, avoid centered symmetry.
Style and light: nuanced, gorgeous plein-air color as if by a Japanese animation background painter, grounded painterly fantasy with rich atmospheric perspective and believable material and scale. Almost like a screenshot of an exquisite real-time open world. Beautiful contrast between clear warm direct sunlight from the upper left and cooler shaded forms, scattering in the valley. Restrained hand-painted texture, fine details, details and shapes stay sharp. 
Avoid: cutouts, exaggerated shapes, cartoons, ink outlines, plastic or toys, framing trees, large foreground objects, giant buildings, sci-fi, ruins floating in the sky, balloons, people, vehicles, logos, text or symbols, borders, interface, bloom, vignette or lens flare.
```

### Petal Plaza

[spring.webp](../public/art/spring.webp)

```text
Use case: stylized-concept
Asset type: a very wide 2:1 panoramic environment matte for the 3D background of a premium fantasy adventure game, high resolution. Full bleed landscape.
Primary request: a stunning sunlit vista. A beautifully sunlit, rolling spring valley ablaze with delicate groves of pink and pale coral flowering trees interspersed with the fresh green of leafy new growth and dark green cypresses. A distant white limestone city of spires and bridges spread along the ridges. A glimmering lake under a line of blue and lilac peaks, a few snow capped. Vibrant turquoise cerulean spring sky with long delicate wisps of cloud and a few towering white pearlescent cloud formations. Dappled sunshine. Trees on the hills across the valley no trees in the immediate foreground, light haze at the horizon but high contrast sunlit picturesque detail throughout the rest of the image.
Composition: looking horizontally into the far distance from a camera at a high overlook, with nothing in the immediate foreground. Wide panoramic horizontal landscape with clean clear atmosphere. The horizon is 57 percent down from the top. Large areas of clear luminous, saturated sky at top, streaks of fine white clouds and beautiful painterly cumulus with pearl highlights and colored shadows. A few tiny birds for scale. Majestic landscape fills the space between 35% and 68% down so the landmarks are visible over the playable 3D foreground which covers lower 40%. There should be interesting details and natural variation across the entire composition including the sides, avoid centered symmetry.
Style and light: nuanced, gorgeous plein-air color as if by a Japanese animation background painter, grounded painterly fantasy with rich atmospheric perspective and believable material and scale. Almost like a screenshot of an exquisite real-time open world. Beautiful contrast between clear warm direct sunlight from the upper left and cooler shaded forms, scattering in the valley. Restrained hand-painted texture, fine details, details and shapes stay sharp. 
Avoid: cutouts, exaggerated shapes, cartoons, ink outlines, plastic or toys, framing trees, large foreground objects, giant buildings, sci-fi, ruins floating in the sky, balloons, people, vehicles, logos, text or symbols, borders, interface, bloom, vignette or lens flare.
```

### Red Rock Ridge

[canyon.webp](../public/art/canyon.webp)

```text
Use case: stylized-concept
Asset type: a very wide 2:1 panoramic environment matte for the 3D background of a premium fantasy adventure game, high resolution. Full bleed landscape.
Primary request: a stunning sunlit vista. Endless red sandstone canyons under vast blue and violet skies toward the end of the afternoon. Dramatic shadowed buttes and wind-eroded, richly layered sheer cliffs, mesas and arches in the distance with pink, violet, russet, warm honey and fiery sienna hues. A turquoise river shimmering at the bottom of a ravine with patches of dark green cedar, and a cliff city of small pale ancient stone buildings far to the right, the slender remnants of a warm ochre aqueduct bridging two smaller formations on the left. The warm, low, golden sunlight catches the high towers of rock, contrasted against beautiful cool violet shadows and glowing edges of clouds.
Composition: looking horizontally into the far distance from a camera at a high overlook, with nothing in the immediate foreground. Wide panoramic horizontal landscape with clean clear atmosphere. The horizon is 57 percent down from the top. Large areas of clear luminous, saturated sky at top, streaks of fine white clouds and beautiful painterly cumulus with pearl highlights and colored shadows. A few tiny birds for scale. Majestic landscape fills the space between 35% and 68% down so the landmarks are visible over the playable 3D foreground which covers lower 40%. There should be interesting details and natural variation across the entire composition including the sides, avoid centered symmetry.
Style and light: nuanced, gorgeous plein-air color as if by a Japanese animation background painter, grounded painterly fantasy with rich atmospheric perspective and believable material and scale. Almost like a screenshot of an exquisite real-time open world. Beautiful contrast between clear warm direct sunlight from the upper left and cooler shaded forms, scattering in the valley. Restrained hand-painted texture, fine details, details and shapes stay sharp. 
Avoid: cutouts, exaggerated shapes, cartoons, ink outlines, plastic or toys, framing trees, large foreground objects, giant buildings, sci-fi, ruins floating in the sky, balloons, people, vehicles, logos, text or symbols, borders, interface, bloom, vignette or lens flare.
```

### Grass

[meadow.webp](../public/art/meadow.webp)

```text
Use case: game-texture
Asset type: square seamless texture, full-bleed albedo for a realtime 3D game environment.
Primary request: A square perfectly orthographic tileable seamless repeat texture of a sunlit alpine grassy meadow seen from directly above, for an original painterly, grounded, vibrant adventure game. A patch of grass filling entire image, roughly 8m across. The color is mostly balanced warm sap greens, olive undertones with beautiful small groups of lime-yellow brush stroke highlights. Lush dense but low grass. Delicate hand-painted flattened groups of blades, slight painterly swirls, different lengths in natural clusters, visually quiet overall. Occasional small scattered rocks and rare tiny white bell flowers almost too small to notice. Tiny glimpses of warm ochre soil in some places. Subtle details. Visible organic brushwork in natural irregular groupings. Contrasts locally, avoid large-scale color variations or anything that looks like a landmark when tiled.
Lighting: soft diffuse neutral lighting without any directional shading; no cast shadows or specular highlights. Pure diffuse albedo.
Constraints: Strictly top-down and seamless along all four edges, avoid vignette and edge fading, no sky, no perspective, no horizons, no paths, no characters, no large clumps of flowers, no outlines, no grid, no borders, no text, no interface.
```

### Ochre ground

[grit.webp](../public/art/grit.webp)

```text
Use case: game-texture
Asset type: square seamless tile, full bleed ground albedo for an open world 3D game environment.
Subject: An approximately 7 meter patch of sandy iron-rich gold and red sandstone desert floor, intricate pale sand, large areas of bare golden ochre with very subtle swirls of wind across dust, rust-colored gravel in a few small patches, and the occasional tiny tuft of dried grass and sage. Sun-dried sand with hints of small irregular cracked areas and scattered orange pebbles. Very subtle shadowing. Lots of negative space, avoid large rocks. Realistic proportions, natural variety and beautiful expressive hand painted texture of an elegant modern Japanese fantasy adventure game's environments, grounded in reality, restrained brushwork, fine details in close view but seemingly quiet and uniform at a distance.
Lighting: soft diffuse flat light, no strong shadows, no visible sunlight direction. Albedo only.
Constraints: perfectly flat, orthographic top down view from directly overhead, seamless repeat on four sides. No perspective. No frame, borders, horizon, sky, text, iconography, large stones or other figures, no footprints or tire tracks and no vignette.
```

### Snow

[snow.webp](../public/art/snow.webp)

```text
Use case: game-texture
Asset type: square seamless tile, full bleed ground albedo for an open world 3D game environment.
Subject: An approximately 7 meter patch of sunlit, slightly windblown ivory snow, pale ultramarine shadows in rounded shallow folds, tiny glints and flecks of crystalline ice, subtle thin undulating streaks over a mostly matte surface. Some smaller patches of underlying frozen bluish-grey gravel peeking through the snow, a few slender straws of pale straw-colored grass visible here and there. Mostly snow and restrained colors, extremely subtle shadowing, no tracks. Realistic proportions, natural variety and beautiful expressive hand painted texture of an elegant modern Japanese fantasy adventure game's environments, grounded in reality, restrained brushwork, fine details in close view but seemingly quiet and uniform at a distance.
Lighting: soft diffuse flat light, no strong shadows, no visible sunlight direction. Albedo only.
Constraints: perfectly flat, orthographic top down view from directly overhead, seamless repeat on four sides. No perspective. No frame, borders, horizon, sky, text, iconography, large stones or other figures, no footprints or tire tracks and no vignette.
```

### Masonry

[limestone.webp](../public/art/limestone.webp)

```text
Use case: game-texture
Asset type: square seamless tile, full-bleed albedo for walls of an open world 3D game environment.
Subject: A perfectly straight-on orthographic seamless hand-painted texture of historic Alpine limestone masonry used in a beautiful, stylized yet grounded open world adventure game. Old sun-dappled pale warm gray limestone wall composed of large, hand-cut, subtly beveled rectangular ashlar blocks. Roughly 8 courses running horizontally, 3 to 5 stones wide each row, varied lengths, tightly fitted together, a few shallow fissures and broken corners. Mostly pale warm gray-ivory with subtle variation in hue, pale golden ochre, chalk and pale blue-grey. Recessed medium grey thin mortar, slight tiny local edge highlights, crevice occlusion, worn corners, restrained weathering, faint restrained moss in a few recesses. Rich understated painterly surface details, hand-rendered faceted rock flecks and chips and marks of a stone-cutter, natural brushwork, elegant. Material has to look gorgeous up close but still quiet at a distance.
Lighting: soft diffuse flat light, no broad cast shadows, no sunlight direction. Albedo only.
Constraints: Orthographic front-on, truly flat texture not scene, no perspective, repeating seamlessly along all four edges; do not show the edges of the wall. No sky, no ground, no plants in foreground, no iconography, no logos, no interface, no large damage, no outlines, no border, no vignette, no text.
```

### Paving stones

[courtyard.webp](../public/art/courtyard.webp)

```text
Use case: game-texture
Asset type: square seamless tile, full-bleed albedo for a realtime 3D game stone courtyard.
Subject: A perfectly top-down orthographic beautifully hand-painted seamless material of a medieval alpine courtyard's limestone flagstone pavement, as seen in a vibrant yet grounded open world fantasy adventure game. Soft worn warm light grey to muted tan weathered stone paving. Use random ashlar pattern with rectangular large and medium square slabs of varied sizes fitted together, visible muted small brown-grey joints with a hint of sand and very sparse olive moss in the crevices. About 7 stones across and 7 vertically. Restrained hand-painted weathering, fine rock chips near the joints, elegant painterly facets and subtly broken edges, quiet neutral warm gray. Mostly lighter limestone with occasional cooler and warmer tints. Ground has been walked on for hundreds of years. Quiet enough to work well as a repeated 3d texture.
Lighting: diffuse flat light without shadows from the sun. Slight local crevice occlusion. Albedo only.
Constraints: View looking straight down, texture only, no perspective, no three-dimensional environment, fills the entire square exactly, seamless repeat at all four edges, no edge fade, no vignette, no outlines, no writing, no elaborate designs, no logos or characters, no dirt stains, no plants on ground, no painted lines.
```

### Trailing ivy

[ivy.webp](../public/art/ivy.webp)

```text
Use case: game-texture
Asset type: isolated foliage decal asset with a truly transparent background for 3D game walls, wide horizontal image, approximately 2:1.
Primary subject: A SINGLE continuous irregular horizontal fringe of small, elegant leafed ivy vines spilling over the completely invisible top of an ancient limestone wall, facing the camera square-on. GREEN IVY LEAVES AND STEMS ONLY ON ALPHA. Natural, detailed and beautiful, with romantic painterly brushwork for a lush, sunlit, grounded Japanese fantasy adventure game. The foliage will spread over roughly 7 metres in the actual game. A thin but richly textured mass of natural green leaves along the upper edge. A few intertwined long, thin vines drape down toward the bottom, in irregular tapered clusters, with naturally asymmetric dense and sparse stretches. Many hundreds of small heart-shaped leaves in rich jade, emerald and olive green, pale golden new leaf tips, bright sunlit highlights, deep transparent gaps, thin woody stems. Show a few tiny white star shaped flowers, mostly green. The clustered foliage is slightly thicker toward the upper left. Each leaf should be very small compared to the asset. Visible dimensional lighting with bright top surfaces and cooler shadows beneath. Lots of transparency, especially under the hanging vines.
Composition: The invisible support runs horizontally just beneath the top edge of image. Be sure that the whole leafy cluster is isolated and fits entirely inside the canvas, no cropped stems at the bottom. Avoid any grid or evenly spaced hanging lengths, avoid symmetry. 
Do not include the wall, tree trunks, ground, branches outside of this single clump, background, backdrop, sky, frame, text, symbols, other objects, drop shadows, borders, outline or multiple separate assets.
```
