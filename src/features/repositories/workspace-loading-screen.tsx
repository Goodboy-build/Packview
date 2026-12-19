import { useState } from 'react'

import './workspace-loading-screen.css'

import logo from '../../../website/assets/logo-on-dark.svg?no-inline'
import moonlitPack from '../../../website/assets/moonlit-pack.webp'

interface WorkspaceLoadingScreenProps {
  exiting: boolean
}

export function WorkspaceLoadingScreen({ exiting }: WorkspaceLoadingScreenProps) {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) {
    return null
  }

  return (
    <div
      className='workspace-loading'
      data-exiting={exiting ? '' : undefined}
      aria-hidden={exiting || undefined}
      onAnimationEnd={(event) => {
        if (exiting && event.currentTarget === event.target) {
          setDismissed(true)
        }
      }}
    >
      <div className='workspace-loading-content'>
        <div className='workspace-loading-art'>
          <img
            src={moonlitPack}
            alt=''
          />
        </div>
        <h1 className='workspace-loading-logo'>
          <img
            src={logo}
            alt='Packview'
            width='607'
            height='102'
          />
        </h1>
        <p
          className='workspace-loading-status'
          role='status'
        >
          <span
            className='workspace-loading-indicator'
            aria-hidden='true'
          >
            <span />
            <span />
            <span />
          </span>
          Restoring workspace…
        </p>
      </div>
    </div>
  )
}
