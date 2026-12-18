import './tail.css'

import { createTailLayers } from './tail-art'

const copy = document.querySelector('#copy')
const commands = document.querySelector('#commands')
const label = copy.querySelector('span')
let resetLabel

if (navigator.clipboard?.writeText) {
  copy.hidden = false
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(commands.textContent)
      label.textContent = 'Copied!'
    } catch {
      label.textContent = 'Copy failed'
    }

    clearTimeout(resetLabel)
    resetLabel = setTimeout(() => {
      label.textContent = 'Copy commands'
    }, 2400)
  })
}

const preview = document.querySelector('#show-preview')
const dialog = document.querySelector('#dashboard-preview')

if (typeof dialog.showModal === 'function') {
  preview.setAttribute('aria-haspopup', 'dialog')
  preview.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }

    event.preventDefault()
    preview.focus({ preventScroll: true })
    dialog.showModal()
  })
}

const scene = document.querySelector('.pack-tails')
const art = document.querySelector('.landscape img')
const motion = matchMedia('(prefers-reduced-motion: no-preference)')
const visibleTails = new Set()
let activeTail
let tailTimer
let firstWag = true

function scheduleWag() {
  clearTimeout(tailTimer)
  if (document.hidden || !motion.matches) {
    activeTail?.classList.remove('is-wagging')
    activeTail = undefined
    return
  }

  if (activeTail && !visibleTails.has(activeTail)) {
    activeTail.classList.remove('is-wagging')
    activeTail = undefined
  }

  if (!activeTail && visibleTails.size) {
    const delay = firstWag ? 1200 + Math.random() * 600 : 2000 + Math.random() * 3000
    tailTimer = setTimeout(() => {
      const candidates = [...visibleTails]
      activeTail = candidates[Math.floor(Math.random() * candidates.length)]
      firstWag = false
      activeTail.classList.add('is-wagging')
    }, delay)
  }
}

if (scene && art && 'IntersectionObserver' in window) {
  let sceneVisible = false
  let setupAttempted = false
  const sceneObserver = new IntersectionObserver(([entry]) => {
    sceneVisible = entry.isIntersecting
    startTailObserver()
  })

  function startTailObserver() {
    if (setupAttempted || !sceneVisible || document.hidden || !motion.matches || !art.naturalWidth) {
      return
    }

    setupAttempted = true
    sceneObserver.disconnect()
    let tails
    try {
      tails = createTailLayers(scene, art)
    } catch {
      // Canvas reads may be blocked. The original hero stays visible.
      return
    }

    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.intersectionRatio >= 0.75) {
          visibleTails.add(entry.target)
        } else {
          visibleTails.delete(entry.target)
        }
      }

      scheduleWag()
    }, { threshold: 0.75 })

    for (const tail of tails) {
      observer.observe(tail)
      tail.addEventListener('animationend', event => {
        if (event.animationName !== 'pack-tail-wag' || tail !== activeTail) {
          return
        }

        tail.classList.remove('is-wagging')
        activeTail = undefined
        scheduleWag()
      })
    }
  }

  function refreshTailAnimation() {
    startTailObserver()
    scheduleWag()
  }

  sceneObserver.observe(scene)
  art.addEventListener('load', startTailObserver, { once: true })
  document.addEventListener('visibilitychange', refreshTailAnimation)
  motion.addEventListener('change', refreshTailAnimation)
}
