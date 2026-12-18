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
