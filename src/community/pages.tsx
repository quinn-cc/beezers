import { ArrowUpRight, Download, Flag, MessageSquare, Shield, Users } from 'lucide-preact'
import { gameVersion } from '../shared/version.mjs'

export function About() {
  return (
    <article class="read-page">
      <div class="lead-copy">
        <h2>About Beezers</h2>
        <p>
          Beezers is a free, open-source multiplayer tank game. Pick a color, take the driver’s seat and turn
          a shot around a corner. A well-timed jump can save you. A lucky white flag can change the whole
          match.
        </p>
        <div class="row">
          <a href="/" class="primary">
            Play in browser
            <ArrowUpRight />
          </a>
          <a href="/downloads/" class="secondary">
            <Download /> Download for desktop
          </a>
        </div>
      </div>
      <section>
        <h3>
          <Flag /> Your first match
        </h3>
        <p>
          Start with Quick Play for a solo match against bots. Press U, right-click or tap Spawn when you’re
          ready. Drive with I, J, K and L. Hold Space to jump each time you land. Press F or E to fire, Q to
          drop a flag and D to use a special ability. R identifies a target. You can rebind these in Controls.
        </p>
        <p>
          Try the Flag Guide to see each power in action. Some powers change your tank’s shape. Others change
          what your opponents can see.
        </p>
      </section>
      <section>
        <h3>
          <Users /> Playing together
        </h3>
        <p>
          Open Multiplayer to join a public arena. For a game with friends, create a private server and send
          them the six-character code. Browser and desktop players can join the same match.
        </p>
        <p>
          Press N to talk to everyone, M to talk to teammates or the period key to message another player. Use
          the left and right arrows to switch recipients.
        </p>
      </section>
      <section>
        <h3>
          <Shield /> Names and permissions
        </h3>
        <p>
          You can play as a guest. <a href="#register">Verify an account</a> to reserve your name. The blue
          column on the scoreboard shows + for verified pilots and @ for match admins. Hosts can share access
          with <a href="#groups">player groups</a>.
        </p>
      </section>
      <section>
        <h3>Feedback</h3>
        <p>
          <a href="#feedback/feature">Suggest a feature</a> or <a href="#feedback/bug">report a bug</a>.
          Browse <a href="#feedback">existing feedback</a> to see what other players have found. Sign in to
          post or reply.
        </p>
      </section>
      <section>
        <h3>Credits</h3>
        <p>
          Beezers is an independent game inspired by BZFlag. The BZFlag recordings are credited in the{' '}
          <a href="/sounds/NOTICE.txt">sound notices</a> and distributed under the{' '}
          <a href="/sounds/MPL-2.0.txt">Mozilla Public License 2.0</a>.
        </p>
      </section>
    </article>
  )
}
export function Updates() {
  return (
    <article class="read-page">
      <div class="lead-copy">
        <p class="section-label">Beezers {gameVersion}</p>
        <h2>Build a world with your own rules</h2>
        <p>
          Change gravity, driving speed and weapon settings in a private world. Give Shield another hit, add a
          Wings jump or tune High Speed. Set a time or score limit, or keep playing for as long as you like.
        </p>
      </div>
      <section>
        <h3>Pick your team</h3>
        <p>
          Harbor League has four teams of ten on Windward Isle XL. Night Shift has two teams of twenty on
          Moonrise Pass. Join Red Rock Rumble for a Rogue free-for-all or raid the rooftop bases in
          Apocalypse, a 20-a-side Red versus Green capture match. All four worlds run continuously and reserve
          40 seats for drivers. Observers can watch separately. Choose a side and press Spawn when you’re
          ready.
        </p>
        <a class="primary" href="/?multiplayer=1">
          Browse arenas <ArrowUpRight />
        </a>
      </section>
      <section>
        <h3>Mods</h3>
        <p>
          Try Tremors to send out a pulse when you land, or Mirage to leave a decoy when you pick up a flag.
          Open the <a href="#mods">Mod Bank</a> to preview the artwork and see the author’s settings. Install
          mods in the downloaded game. Creators can <a href="#mods/submit">submit a package</a> for review.
        </p>
      </section>
      <section>
        <h3>A new garage</h3>
        <p>
          Everyone starts with Comet. You can support Beezers by buying an optional tank for your pilot.
          Osprey, Badger, Bumble and Monarch have the same hitbox and driving stats as Comet.
        </p>
      </section>
      <section>
        <h3>In the cockpit</h3>
        <p>
          Steer with the keyboard until you move the mouse. Hold Space for consecutive jumps. Radar shows flag
          carriers and relative height. Carry your own team flag home or protect it on the move. Only a Seer
          can identify a pilot using Stealth or Cloaking.
        </p>
        <p>
          Desktop starts in fullscreen at a 60 FPS limit. Select windowed mode or change the frame cap in
          Graphics. Choose a preset or fine-tune individual effects in Advanced.
        </p>
      </section>
      <section>
        <h3>Highcross and Ashfall Abbey</h3>
        <p>
          Try both maps in Quick Play or a private match. Race over the meadow on Highcross’s elevated
          crossings. On Ashfall Abbey, take the high gallery between two keeps or drive through a dark crypt.
        </p>
      </section>
      <section>
        <h3>Watch a match</h3>
        <p>
          Choose Join as observer to follow the highest-scoring driver. Click any player on the scoreboard to
          stay with their cockpit. Choose Follow leader to switch automatically again.
        </p>
      </section>
      <section>
        <h3>Radar and controls</h3>
        <p>
          Adjust Radar size in Settings. Arrows show distant objectives. A marker points up or down for tanks
          at a different height. Headlights switch on automatically in dark passages. Z gives you manual
          control and Shift + Z toggles sound.
        </p>
        <p>
          Press Tab or Shift + Tab to cycle through matching slash commands and player names. Chat stays at
          the bottom of the console.
        </p>
      </section>
      <section>
        <h3>Player feedback</h3>
        <p>
          <a href="#feedback">Search feedback</a> to see what’s in progress, suggest a feature or report a
          bug.
        </p>
      </section>
      <section>
        <h3>Desktop updates</h3>
        <p>
          Beezers checks for updates when you open the desktop game. Select Update now to get the latest
          installer or Later to keep playing. If you have an older version,{' '}
          <a href="/downloads/">download this release</a> once.
        </p>
      </section>
      <section>
        <h3>Private matches and mods</h3>
        <p>
          Pick the map and rules for a private match, then invite friends by code. The lobby shows a map
          preview and required mods before you join. Rooms with mods, including Night Shift, require the
          installed game. It asks before downloading any missing packs.
        </p>
      </section>
      <section>
        <h3>Three new flags</h3>
        <p>
          Low Gravity gives you more hang time. High Gravity puts you back on the ground sooner. With Avenger,
          a damaging hit takes out the shooter in your place if they’re holding a flag when the shot lands.
        </p>
      </section>
      <section>
        <h3>In the cockpit</h3>
        <p>
          The standard view spans 60 degrees horizontally, with more room on ultrawide displays. Binoculars
          zoom to 15 degrees. Look through a teleporter to see the far side in real time. The game ships with
          all sound effects.
        </p>
      </section>
      <section>
        <h3>Smarter opponents</h3>
        <p>
          Bots estimate jumps, rebounds and portal paths from what they see. They can react to an identified
          flag and plan a bank shot off a wall.
        </p>
      </section>
      <section>
        <h3>Community</h3>
        <p>
          Reserve your name by email. Verified players can start a discussion and share groups with a host.
          Admins have a visible @ in the match roster.
        </p>
        <a class="line-link" href="#forum">
          <MessageSquare /> Discuss the update
        </a>
      </section>
      <section>
        <p class="section-label">Beezers 2.3</p>
        <h3>Desktop release</h3>
        <p>Windows, macOS and Linux players can join the same game as friends in a browser.</p>
        <a class="line-link" href="/downloads/">
          <Download /> Get the latest build
        </a>
      </section>
    </article>
  )
}
export function Privacy() {
  return (
    <article class="read-page">
      <div class="lead-copy">
        <h2>Privacy and player data</h2>
        <p>
          You can play without creating an account. This page covers the official Beezers service and game
          clients. Independently operated servers can have their own practices.
        </p>
      </div>
      <section>
        <h3>On your device</h3>
        <p>
          Preferences and installed mods are stored on your device. Clearing the site’s data or your local
          game profile removes them. The phone build runs Quick Play locally. Web Quick Play uses the server
          hosting that page.
        </p>
      </section>
      <section>
        <h3>Playing online</h3>
        <p>
          When you connect, the host receives your IP address, pilot name, game inputs, team and match
          activity. Other players see your name and game activity. The server routes chat, including direct
          messages. A private code limits who can join a match. Keep it within your group.
        </p>
      </section>
      <section>
        <h3>Accounts and forums</h3>
        <p>
          Registering stores your name, email address and a salted password hash on the host. The official
          service uses Amazon SES to send account messages. Verification codes expire after ten minutes.
          Sign-in sessions can last up to 30 days. Sign out on shared devices.
        </p>
        <p>
          Forum posts, feedback and pilot names are public. Members and invited hosts can see group details.
          Keep personal information out of posts. Signing out leaves account information, group records and
          posts on the server.
        </p>
      </section>
      <section>
        <h3>Private issue reports</h3>
        <p>
          Choose Report issue to send diagnostics to Beezers.io. Reports include the time, build, system and
          graphics details, error, available stack locations and any note you enter. Leave personal
          information and secrets out of notes. You can report as a guest.
        </p>
        <p>
          Site admins and authorized read-only support tools can review reports for up to 30 days. We use your
          IP address to limit requests. The report record omits your IP, account and chat history.
        </p>
      </section>
      <section>
        <h3>Mod submissions</h3>
        <p>
          The host keeps the reviewed files, your pilot name, submission history, decisions and reviewer
          notes. Only you and authorized reviewers can inspect a pending package. Remove personal details and
          secrets before uploading. Approval makes the package public, including its artwork, sounds, scripts
          and documentation. Taking a release down cannot remove copies that other players have already
          installed.
        </p>
        <p>
          The host may keep a withdrawn, rejected, replaced or revoked package for up to 30 days before
          cleanup. Its review history remains on file.
        </p>
      </section>
      <section>
        <h3>Optional tips and supporter tanks</h3>
        <p>
          You can choose to leave Beezers for Stripe Checkout. Stripe processes payment details and can make
          transaction information available to the project owner. Payment details are never needed to play.
          Read <a href="https://stripe.com/privacy">Stripe’s privacy policy</a>.
        </p>
        <p>
          Guest tips are separate from cosmetic purchases. To restore a purchased tank when you sign in, the
          host stores your pilot account ID, the model, price, order and payment references, purchase status
          and date. Beezers does not store card details.
        </p>
      </section>
      <section>
        <h3>Questions or changes</h3>
        <p>
          To request help with your data, contact a site administrator through the <a href="#forum">forums</a>
          . Include only your public pilot name and a request to get in touch. Never post a password, email
          address or code.
        </p>
      </section>
    </article>
  )
}
