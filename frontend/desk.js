import { startAlbumObserver } from './src/release/desk-observer'

startAlbumObserver()

const button = document.querySelector('#open');
button.addEventListener('click', async () => {
  const { renderProfile } = await import('./profile.js');
  renderProfile(document.querySelector('#profile'));
});
