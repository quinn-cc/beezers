export function editor(owner, signed) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SkyTreads · Sound library</title><link rel="stylesheet" href="/library.css"><link rel="icon" href="/crest.svg"></head>
<body><main>
<a href="/"><img src="/skytreads.svg" width="185" alt="SkyTreads"></a>
<h1>Sound library</h1>
<p id="status" role="status">Checking installed sounds…</p>
${
  owner
    ? `
<p>Choose the folder with the extracted WAVs. This page checks the filenames and SHA-256 hashes on this device. Only matching recordings will be published for everyone to hear.</p>
<div class="actions">
<label>Choose folder<input id="folder" type="file" multiple webkitdirectory></label>
<label>Select WAVs<input id="files" type="file" multiple accept="audio/wav,.wav"></label>
</div>
<output aria-live="polite" id="report"></output>
<button id="publish" disabled>Publish sounds</button>`
    : signed
      ? '<p>Only the Site owner can publish sounds here.</p>'
      : '<a class="login" href="/signin-with-chatgpt?return_to=%2Fsound-library" target="_top">Sign in as Site owner</a>'
}
<p>For a personal sound set, open Settings in the game, choose Audio, then Import folder. Personal imports stay on your device.</p>
<footer><a href="/">Play SkyTreads</a><a href="/licenses">Licenses and credits</a></footer>
</main><script type="module" src="/library.js"></script></body></html>`
}
