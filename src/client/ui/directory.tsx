import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { ArrowLeft } from 'lucide-preact'
import type { PopupProps } from './common.js'
import './directory.css'

export function DirectoryScreen({
  title,
  extra,
  close,
  sidebar,
  children,
  actions,
  section,
}: PopupProps & {
  title: string
  extra: string
  sidebar?: ComponentChildren
  children: ComponentChildren
  actions?: ComponentChildren
  section?: string
}) {
  const view = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    view.current?.focus({ preventScroll: true })
  }, [])
  return (
    <main ref={view} class={'directory ' + extra} aria-label={title} tabIndex={-1}>
      <header class="directory-heading">
        <button data-ui-sound="drop" class="secondary compact" onClick={close} aria-label="Back">
          <ArrowLeft /> <span>Back</span>
        </button>
        <h1>{title}</h1>
        <div class="directory-actions">{actions}</div>
      </header>
      <div class={'directory-layout' + (sidebar ? ' has-sidebar' : '')}>
        {sidebar}
        <div key={section} class="directory-scroll">
          <div class="directory-content">{children}</div>
        </div>
      </div>
    </main>
  )
}
