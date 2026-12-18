const copy = document.querySelector('#copy')
const commands = document.querySelector('#commands')
const status = document.querySelector('#copy-status')

if (navigator.clipboard?.writeText) {
  copy.hidden = false
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(commands.textContent)
      status.textContent = 'Commands copied.'
    } catch {
      status.textContent = 'Copy failed. Select and copy the commands from the terminal block.'
    }
  })
}
