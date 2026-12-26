import { useState } from 'preact/hooks'
import { ArrowLeft, ArrowRight, Download, Search, Upload } from 'lucide-preact'
import { AccountForm, useAccount } from '../client/ui/account.js'
import { modSize } from '../client/mod-bank.js'
import { ModArt, ModGallery, ModSettings, ModNotes } from '../client/ui/mod-art.js'
import { MAX_SUBMISSION_BYTES, type ModRef } from '../shared/mods.js'
import { useResource } from './api.js'
import { Inspect, Reviewers, SubmissionList } from './review.js'
import './marketplace.css'

// Only built-in mods can use these preview IDs. Package settings and media
// counts always come from the published version, including for community mods.
const fieldNotes = new Map([
  [
    'mirage',
    {
      kind: 'Flag pickup',
      tip: 'Approach a flag from cover. Turn as you collect it so the decoy stays in the firing lane while you take a different route. A shot spent on the copy gives you time to line up your own.',
    },
  ],
  [
    'moonrise',
    {
      kind: 'Map variant',
      tip: 'Select Moonrise Pass when you create a world. The four tunnels under the ridge keep you out of sight. Follow the turquoise trim back up to the high lanes for a clearer shot across the pass.',
    },
  ],
  [
    'tremors',
    {
      kind: 'Landing effect',
      tip: 'Watch the radar for tanks below your ledge. Aim to land between them, then use the recharge time to climb back up. If you see a tank overhead, move away from its landing spot.',
    },
  ],
])

function modFeatures(info: ModRef) {
  const count = (n: number | undefined, label: string) => n && n + ' ' + label + (n === 1 ? '' : 's')
  return [
    fieldNotes.get(info.preview ?? '')?.kind,
    info.scripted && 'Gameplay script',
    count(info.settings?.length, 'world setting'),
    count(info.sounds, 'sound'),
    count(info.screenshots, 'screenshot'),
    info.notes && 'Creator notes',
  ]
    .filter(Boolean)
    .join(' · ')
}

function Browse({ slug }: { slug?: string }) {
  const { data, state, refresh } = useResource<ModRef[]>('mods')
  const [search, filter] = useState('')
  const query = search.trim().toLowerCase()
  const items = data?.filter((mod) =>
    [mod.name, mod.author, mod.description, modFeatures(mod), ...(mod.settings ?? []).map((s) => s.label)]
      .join(' ')
      .toLowerCase()
      .includes(query),
  )
  const info = data?.find((mod) => mod.id === slug)
  const guide = info && fieldNotes.get(info.preview ?? '')
  if (slug)
    return (
      <div class="stack">
        <div class="row">
          <a class="line-link" href="#mods">
            <ArrowLeft />
            All mods
          </a>
          {refresh}
        </div>
        {state}
        {data && !info && <p role="status">This mod is no longer available.</p>}
        {info && (
          <article class="market-detail panel">
            <ModGallery info={info} key={info.sha256} />
            <div class="pad stack">
              <h2>{info.name}</h2>
              <p>
                By <b>{info.author}</b> · v{info.version} · {modSize(info.bytes)}
              </p>
              <small class="mod-features">{modFeatures(info)}</small>
              <p class="market-summary">{info.description}</p>
              {guide && (
                <section class="field-notes">
                  <h4>How to play</h4>
                  <p>{guide.tip}</p>
                </section>
              )}
              <ModSettings info={info} explain />
              {info.notes && <ModNotes info={info} key={info.sha256} />}
              <div class="row">
                <a class="primary" href={'/?mods=' + info.id}>
                  View in game <ArrowRight />
                </a>
                <a class="line-link" href="/downloads/">
                  <Download />
                  Get Beezers
                </a>
              </div>
              <p>
                Download {info.name} from the Mod Bank in your browser or desktop game. Choose Create world to
                start a private match with it enabled.
              </p>
              <details>
                <summary>File details</summary>
                <small>API {info.api} · SHA-256</small>
                <code>{info.sha256}</code>
              </details>
            </div>
          </article>
        )}
      </div>
    )
  return (
    <div class="stack">
      <div class="market-tools">
        <h2>Mods{data && <span> {data.length}</span>}</h2>
        <label>
          <Search />
          <input
            type="search"
            aria-label="Search mods"
            placeholder="Search mods or authors"
            value={search}
            onInput={(e) => filter(e.currentTarget.value)}
          />
        </label>
        {refresh}
      </div>
      {state}
      {items &&
        (items.length ? (
          <div class="market-grid">
            {items.map((mod) => (
              <a class="market-card panel" href={'#mods/view/' + mod.id} key={mod.sha256}>
                <ModArt info={mod} />
                <div class="stack">
                  <h3>{mod.name}</h3>
                  <small>
                    By {mod.author} · v{mod.version}
                  </small>
                  <p>{mod.description}</p>
                  <div class="row">
                    <small class="mod-features">{modFeatures(mod) || modSize(mod.bytes)}</small>
                    <ArrowRight />
                  </div>
                </div>
              </a>
            ))}
          </div>
        ) : (
          <p role="status">
            {query ? 'No matching mods. Try another name or author.' : 'There are no published mods yet.'}
          </p>
        ))}
    </div>
  )
}

function Starter() {
  return (
    <div class="stack">
      <h2>Build a mod</h2>
      <p>
        Start with Afterglow. Its Aurora Prism flag improves turning and leaves a decoy when you jump. The
        example includes artwork, sound, a script and adjustable settings.
      </p>
      <div class="row">
        <a class="secondary" href="/examples/afterglow-starter.zip" download="afterglow-starter.zip">
          <Download /> Download example ZIP
        </a>
        <a href="/?mods=editor" class="line-link">
          Blueprint editor <ArrowRight />
        </a>
      </div>
      <h3>Build with a coding agent</h3>
      <p>
        The example includes AGENTS.md. Open the extracted folder in your coding agent and ask it to read that
        file. It explains the mod API, package limits and how to check your work.
      </p>
      <div class="row">
        <a class="line-link" href="/examples/AGENTS.md" download="AGENTS.md">
          <Download /> Download AGENTS.md
        </a>
        <a class="line-link" href="/examples/beezers-mod-reference.zip" download="beezers-mod-reference.zip">
          <Download /> Download creator reference
        </a>
      </div>
      <ol>
        <li>
          Unzip Afterglow and open <code>examples/afterglow/manifest.json</code>. Give your mod a unique ID
          and name. Increase the three-part version for updates.
        </li>
        <li>
          Edit the flag, script and settings. ZIP only the contents of <code>examples/afterglow/</code> so{' '}
          <code>manifest.json</code> sits at the archive root. Leave AGENTS.md and reference files outside.
        </li>
        <li>Sign in with a verified pilot account and submit your ZIP or standalone JSON for review.</li>
      </ol>
      <details class="market-guide">
        <summary>Package requirements</summary>
        <ul>
          <li>Choose a unique mod ID. Give updates a higher three-part version.</li>
          <li>
            Put <code>manifest.json</code> at the root of your ZIP. Reference each file once. Use lowercase
            paths and keep both the archive and its contents within 2 MiB and 48 files.
          </li>
          <li>
            Optional assets include a PNG cover and up to three screenshots (1280 × 720 each), PNG flag prints
            (512 × 512) and optional plain-text readme and license files.
          </li>
          <li>
            Add up to five mono 16-bit PCM WAV effects, each up to three seconds at 22050, 44100 or 48000 Hz.
          </li>
          <li>
            Scripts use the Beezers event API. Use up to five JavaScript files, 12 KiB total. External
            libraries and executable files are blocked.
          </li>
          <li>For a single blueprint, export JSON from the Blueprint editor and submit it directly.</li>
        </ul>
      </details>
      <p>
        The creator reference includes the script API, file formats, JSON editor schemas and examples from
        Mirage and Tremors. Keep it outside your mod folder.
      </p>
    </div>
  )
}

function Submit({ name }: { name?: string }) {
  const [file, select] = useState<File>()
  const [busy, work] = useState(false)
  const [error, warn] = useState('')
  async function send() {
    if (!file || busy) return
    warn('')
    work(true)
    try {
      if (!file.size || file.size > MAX_SUBMISSION_BYTES) throw Error('Choose a nonempty file up to 2 MiB.')
      if (!/\.(json|zip)$/i.test(file.name)) throw Error('Choose a JSON blueprint or ZIP package.')
      const response = await fetch('/api/community/mods/submit', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(45000),
        body: file,
        headers: {
          'X-Beezers': 'account',
          'Content-Type': /\.zip$/i.test(file.name) ? 'application/zip' : 'application/json',
        },
      })
      const result = await response.json()
      if (!response.ok) throw Error(result.error || 'The package could not be submitted.')
      if (location.hash === '#mods/submit') location.hash = '#mods/inspect/' + result.id
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Check My submissions before trying again.')
    } finally {
      work(false)
    }
  }
  return (
    <div class="access market-submit">
      <Starter />
      <section class="panel pad">
        {name ? (
          <form
            class="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <h3>Submit for review</h3>
            <p>
              This version stays private until a reviewer approves it. The Mod Bank will list <b>{name}</b> as
              the author.
            </p>
            <label class="form-label">
              Mod package
              <input
                type="file"
                required
                accept=".zip,.json"
                disabled={busy}
                onChange={(e) => {
                  select(e.currentTarget.files?.[0])
                  warn('')
                }}
              />
              <small>{file ? modSize(file.size) : 'ZIP or JSON · 2 MiB maximum'}</small>
            </label>
            <label class="row market-attest">
              <input type="checkbox" required disabled={busy} key={file?.name} />I have permission to share
              all the included art, code and other files publicly.
            </label>
            {error && (
              <p role="alert" class="error-text">
                {error}
              </p>
            )}
            <button class="primary" disabled={!file || busy}>
              <Upload />
              {busy ? 'Checking package…' : 'Submit for review'}
            </button>
          </form>
        ) : (
          <div class="stack">
            <h3>Sign in to submit a mod</h3>
            <p>Use your verified Beezers account so you can track feedback and publish updates.</p>
            <AccountForm />
          </div>
        )}
      </section>
    </div>
  )
}

export function Marketplace({ section, item }: { section?: string; item?: string }) {
  const { account } = useAccount()
  const name = account?.player?.name
  const reviewer = !!account?.modReviewer
  const owner = account?.player?.role === 'owner'
  const page = item && /^\d{1,5}$/.test(item) ? Math.min(Number(item), 10000) : 0
  const tab = (id: string, label: string) => (
    <a
      href={'#mods' + (id ? '/' + id : '')}
      aria-current={(section === 'view' || !section ? '' : section) === id ? 'page' : undefined}
    >
      {label}
    </a>
  )
  return (
    <div class="market stack">
      <nav aria-label="Mod Bank" class="market-nav">
        {tab('', 'Browse')}
        {tab('submit', 'Submit a mod')}
        {name && tab('mine', 'My submissions')}
        {reviewer && tab('queue', 'Review queue')}
        {reviewer && tab('published', 'Published')}
        {owner && tab('reviewers', 'Reviewers')}
      </nav>
      {!section || section === 'view' ? (
        <Browse slug={item} />
      ) : !account ? (
        <p role="status">Checking your account…</p>
      ) : section === 'submit' || !name ? (
        <Submit name={name} />
      ) : section === 'mine' || (reviewer && (section === 'queue' || section === 'published')) ? (
        <SubmissionList view={section} page={page} />
      ) : section === 'reviewers' && owner ? (
        <Reviewers />
      ) : section === 'inspect' && item && /^[a-f0-9]{24}$/.test(item) ? (
        <Inspect id={item} reviewer={reviewer} />
      ) : (
        <p role="alert">This section is unavailable to your account.</p>
      )}
    </div>
  )
}
