import { render } from 'preact'
import { useState, useEffect } from 'preact/hooks'
import { ArrowUpRight, BadgeCheck, Download, MessageSquare, Users, UserRound } from 'lucide-preact'
import { AccountProvider, AccountForm, useAccount } from '../client/ui/account.js'
import { Groups } from './groups.js'
import { Forum } from './forum.js'
import './community.css'

function Home() {
  const { account } = useAccount()
  const me = account?.player?.name
  const [route, go] = useState(location.hash)
  const [page, key, offset] = route.slice(1).split('/')
  const groups = page === 'groups'
  const signing = page === 'account' || page === 'register'
  const title = groups ? 'Groups' : signing ? 'Account' : 'Forums'
  useEffect(() => {
    const next = () => {
      go(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', next)
    return () => window.removeEventListener('hashchange', next)
  }, [])
  useEffect(() => {
    document.title = title + ' · Beezers'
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
          <a class="get" href="/downloads/">
            <Download />
            Download
          </a>
          <a class="back" href="/">
            Play in browser <ArrowUpRight />
          </a>
        </nav>
      </header>
      <div class="banner">
        <div class="wrap">
          <h1>Community</h1>
        </div>
      </div>
      <nav class="sections" aria-label="Community">
        <div class="wrap">
          <a href="#forum" aria-current={title === 'Forums' ? 'page' : undefined}>
            <MessageSquare />
            Forums
          </a>
          <a href="#groups" aria-current={groups ? 'page' : undefined}>
            <Users />
            Groups
          </a>
          <a href="#account" aria-current={signing ? 'page' : undefined} class="account">
            {me ? <BadgeCheck /> : <UserRound />}
            <span>{me || 'Sign in'}</span>
          </a>
        </div>
      </nav>
      <main class="wrap" key={me || 'guest'}>
        {!account ? (
          <p role="status">Checking your account…</p>
        ) : !account.enabled || !account.secure || signing || (!me && groups) ? (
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
                {groups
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
        ) : groups && me ? (
          <Groups user={me} selected={valid} create={key === 'new'} />
        ) : (
          <Forum
            key={route}
            user={me}
            topic={valid}
            page={Number.isInteger(index) && index >= 0 && index <= 10000 ? index : 0}
            create={key === 'new'}
          />
        )}
      </main>
      <footer class="wrap">
        <span>Beezers</span>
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
