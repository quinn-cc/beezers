import { ArrowUpRight, Download, Flag, MessageSquare, Shield, Users } from 'lucide-preact'

export function About() {
  return (
    <article class="read-page">
      <div class="lead-copy">
        <h2>About Beezers</h2>
        <p>
          Beezers is a free multiplayer tank game. Pick a color, take the driver’s seat and turn a shot around
          a corner. A well-timed jump can save you. A lucky white flag can change the whole match.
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
          Start with Quick Play for a solo match against bots. Drive with I, J, K and L. Press Space to jump,
          F or E to fire, Q to drop a flag and D to use a special ability. R identifies a target. You can
          rebind these in Controls.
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
        <h3>Credits</h3>
        <p>
          Beezers is an independent game inspired by BZFlag. The original sound effects are credited in the{' '}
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
        <p class="section-label">Beezers 2.4.2</p>
        <h2>Pick your team</h2>
        <p>
          Jump straight into Harbor League for Capture the Flag on Windward Isle, or try a lower-gravity team
          battle on Moonrise Pass in Night Shift. See who’s playing on each team and choose your side. Both
          rooms are human-only, with no time limit or opening countdown.
        </p>
        <a class="primary" href="/?multiplayer=1">
          Browse arenas <ArrowUpRight />
        </a>
      </div>
      <section>
        <h3>Desktop updates</h3>
        <p>
          Starting with this version, Beezers checks for updates when you open the desktop game. Select Update
          now to get the latest installer or Later to keep playing. If you have an older version,{' '}
          <a href="/downloads/">download this release</a> once.
        </p>
      </section>
      <section>
        <h3>Private matches and mods</h3>
        <p>
          Pick the map and rules for a private match, then invite friends by code. The lobby shows a map
          preview and required mods before you join. You decide whether to download a missing mod.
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
          zoom to 15 degrees. Look through a teleporter to see the far side in real time. All 34 sound effects
          now come with the game.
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
          Preferences, optional sound overrides and installed mods are stored on your device. Clearing the
          site’s data or your local game profile removes them. The phone build runs Quick Play locally. Web
          Quick Play uses the server hosting that page.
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
          Forum posts and pilot names are public. Members and invited hosts can see group details. Keep
          personal information out of posts. Signing out leaves account information, group records and posts
          on the server.
        </p>
      </section>
      <section>
        <h3>Optional tips</h3>
        <p>
          When tips are enabled, you can choose to leave Beezers for Stripe Checkout. Stripe processes payment
          details and can make transaction information available to the project owner. Payment details are
          never needed to play. Read <a href="https://stripe.com/privacy">Stripe’s privacy policy</a>.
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
