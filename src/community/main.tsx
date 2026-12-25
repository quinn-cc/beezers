import { donationUrl } from '../shared/support.js'
import { render } from 'preact'
import { useState, useEffect } from 'preact/hooks'
import { ArrowUpRight, BadgeCheck, Download, MessageSquare, Users, UserRound } from 'lucide-preact'
import { AccountProvider, AccountForm, useAccount } from '../client/ui/account.js'
import { gameTitle, gameVersion } from '../shared/version.mjs'
import { Marketplace } from './marketplace.js'
import { TankShop } from './garage.js'
import { Groups } from './groups.js'
import { SupportPage } from './support.js'
import { Admins } from './admins.js'
import { IssueInbox } from './issues.js'
import { About, Updates, Privacy } from './pages.js'
import { Heart, ShieldCheck } from 'lucide-preact'
import { Feedback, NewFeedback } from './feedback.js'
import { Forum } from './forum.js'
import './community.css'

function Home() {
  const { account } = useAccount()
  const me = account?.player?.name
  const [route, go] = useState(location.hash)
  const [path] = route.slice(1).split('?')
  const [page, key, offset] = path.split('/')
  const query = route.slice(path.length + 1)
  const feedback = page === 'feedback'
  const groups = page === 'groups'
  const signing = page === 'account' || page === 'register'
  const owner = account?.player?.role === 'owner'
  const admin = owner || account?.player?.role === 'admin'
  const issues = page === 'issues'
  const info =
    page === 'garage'
      ? 'Supporter tanks'
      : page === 'mods'
        ? 'Mod Bank'
        : feedback
          ? 'Feedback'
          : page === 'updates'
            ? 'Updates'
            : page === 'about'
              ? 'About'
              : page === 'privacy'
                ? 'Privacy'
                : page === 'support'
                  ? 'Support'
                  : page === 'admins'
                    ? 'Admins'
                    : ''
  const title = issues ? 'Issue reports' : info || (groups ? 'Groups' : signing ? 'Account' : 'Forums')
  useEffect(() => {
    const next = () => {
      go(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', next)
    return () => window.removeEventListener('hashchange', next)
  }, [])
  useEffect(() => {
    document.title = title + ' · ' + gameTitle
  }, [title])
  const valid = key && /^[a-f0-9]{24}$/.test(key) ? key : ''
  const index = Number(offset) || 0
  return (
    <>
      <header>
        <nav class="wrap mast">
          <a href="/" class="word">
            <img src="/crest.svg" width="44" height="44" alt="" />
            Beezers
          </a>
          <a class="me-link" href={donationUrl} target="_blank" rel="noopener noreferrer">
            <Heart />
            Donate
          </a>
          <a class="get" href="/downloads/">
            <Download />
            Download
          </a>
          <a class="back" href="/">
            Play in browser <ArrowUpRight />
          </a>
        </nav>
      </header>
      <div class="site-notice">
        <div class="wrap">
          <h1>{issues ? title : info || 'Community'}</h1>
        </div>
      </div>
      <nav class="sections" aria-label="Community">
        <div class="wrap">
          <a href="#forum" aria-current={title === 'Forums' ? 'page' : undefined}>
            <MessageSquare />
            Forums
          </a>
          <a href="#mods" aria-current={page === 'mods' ? 'page' : undefined}>
            Mod Bank
          </a>
          <a href="#garage" aria-current={page === 'garage' ? 'page' : undefined}>
            Garage
          </a>
          <a href="#feedback" aria-current={feedback ? 'page' : undefined}>
            Feedback
          </a>
          <a href="#groups" aria-current={groups ? 'page' : undefined}>
            <Users />
            Groups
          </a>
          <a href="#updates" aria-current={page === 'updates' ? 'page' : undefined}>
            Updates
          </a>
          <a href="#about" aria-current={page === 'about' ? 'page' : undefined}>
            About
          </a>
          {admin && (
            <a href="#issues" aria-current={issues ? 'page' : undefined}>
              Reports
            </a>
          )}
          {owner && (
            <a href="#admins" aria-current={page === 'admins' ? 'page' : undefined}>
              <ShieldCheck />
              Admins
            </a>
          )}
          <a
            href="#account"
            aria-label={me || 'Sign in'}
            title={me || 'Sign in'}
            aria-current={signing ? 'page' : undefined}
            class="account"
          >
            {me ? <BadgeCheck /> : <UserRound />}
            <span>{me || 'Sign in'}</span>
          </a>
        </div>
      </nav>
      <main class="wrap" key={me || 'guest'}>
        {page === 'about' ? (
          <About />
        ) : page === 'privacy' ? (
          <Privacy />
        ) : page === 'updates' ? (
          <Updates />
        ) : page === 'support' ? (
          <SupportPage step={key} id={offset} key={route} />
        ) : page === 'garage' ? (
          <TankShop model={key} />
        ) : page === 'mods' ? (
          <Marketplace section={key} item={offset} key={route} />
        ) : !account ? (
          <p role="status">Checking your account…</p>
        ) : issues && me ? (
          admin ? (
            <IssueInbox key={route} id={valid} query={query} />
          ) : (
            <p>Only site administrators can view private reports.</p>
          )
        ) : page === 'admins' ? (
          owner ? (
            <Admins />
          ) : (
            <div class="stack">
              <h2>Site administrators</h2>
              <p>
                Only the verified site owner can grant and remove site access. To manage players on your own
                server, use{' '}
                <a class="line-link" href="#groups">
                  Groups
                </a>
                .
              </p>
            </div>
          )
        ) : !account.enabled || !account.secure || signing || (!me && (groups || issues)) ? (
          <div class="access">
            <div>
              <h2>
                {me
                  ? 'My account'
                  : groups
                    ? 'Manage your groups'
                    : page === 'register'
                      ? 'Create account'
                      : 'Pilot account'}
              </h2>
              <p>
                {issues
                  ? 'Sign in with a site administrator account to view private reports.'
                  : groups
                    ? 'Sign in to invite pilots, share a group with a host or accept an invitation.'
                    : 'Use the same pilot name on the web and in the desktop game when you play on this server.'}
              </p>
              {me && (
                <a class="line-link" href="#groups">
                  View groups <ArrowUpRight />
                </a>
              )}
            </div>
            <section class="panel pad">
              <AccountForm key={page} start={page === 'register' ? 'register' : 'login'} />
            </section>
          </div>
        ) : feedback && !valid ? (
          key === 'bug' || key === 'feature' ? (
            <NewFeedback key={key} user={me} kind={key} />
          ) : (
            <Feedback key={query} user={me} query={query} />
          )
        ) : groups && me ? (
          <Groups user={me} selected={valid} create={key === 'new'} />
        ) : (
          <Forum
            key={route}
            user={me}
            topic={valid}
            feedback={feedback}
            query={feedback ? query : ''}
            page={Number.isInteger(index) && index >= 0 && index <= 10000 ? index : 0}
            create={key === 'new'}
          />
        )}
      </main>
      <footer class="wrap">
        <span>Beezers {gameVersion}</span>
        <a href="#feedback">Feedback</a>
        <a href="#privacy">Privacy</a>
        <a href={donationUrl} target="_blank" rel="noopener noreferrer">
          Donate
        </a>
        <a href="/downloads/">Downloads</a>
        <a href="/">
          Return to game <ArrowUpRight />
        </a>
      </footer>
    </>
  )
}
render(
  <AccountProvider>
    <Home />
  </AccountProvider>,
  document.getElementById('community')!,
)
