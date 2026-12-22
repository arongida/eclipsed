import Phaser from 'phaser';
import { createGame, fetchGame, GameConnection, saveName, savedName, serverUrl } from './net';
import { NotificationSettings } from './notifications';
import { GameScene } from './scenes/GameScene';

const lobby = document.getElementById('lobby') as HTMLDivElement;
const form = document.getElementById('lobby-form') as HTMLFormElement;
const nameInput = document.getElementById('name') as HTMLInputElement;
const button = document.getElementById('lobby-button') as HTMLButtonElement;
const text = document.getElementById('lobby-text') as HTMLParagraphElement;
const errorBox = document.getElementById('lobby-error') as HTMLDivElement;

const gameId = new URLSearchParams(location.search).get('game');
const bootStatus = document.getElementById('boot-status') as HTMLDivElement;
const bootError = document.getElementById('boot-error') as HTMLDivElement;

/** Errors go on screen too, so a blank page always says why. */
function showError(message: string) {
  bootError.textContent = `${bootError.textContent ? `${bootError.textContent}\n` : ''}${message}`;
  bootError.classList.add('show');
}
window.addEventListener('error', (e) => showError(`Error: ${e.message}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`));
window.addEventListener('unhandledrejection', (e) => showError(`Error: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`));

function setStatus(text: string) {
  bootStatus.textContent = text;
}
// The scene clears the status once it has drawn the game.
window.addEventListener('eclipsed:drawn', () => setStatus(''), { once: true });
const notificationSettings = new NotificationSettings();

function showLobby(message: string, buttonLabel: string) {
  text.textContent = message;
  button.textContent = buttonLabel;
  nameInput.value = savedName();
  lobby.classList.add('show');
  nameInput.focus();
}

async function enterGame(id: string, name: string) {
  lobby.classList.remove('show');
  setStatus('Joining the game…');
  const slow = setTimeout(() => setStatus(`Still waiting for the game server at ${serverUrl}. Is it running (npm run dev)?`), 6000);
  let connection: GameConnection;
  try {
    connection = await GameConnection.join(id, name);
  } finally {
    clearTimeout(slow);
  }
  const netStatus = document.getElementById('net-status') as HTMLDivElement;
  connection.onOnline((online) => netStatus.classList.toggle('show', !online));
  setStatus('Drawing the galaxy…');
  new Phaser.Game({
    // WebGL when the browser offers it; plain canvas drawing when it doesn't (for example
    // Chrome with graphics acceleration turned off). ?canvas forces canvas, for testing.
    type: new URLSearchParams(location.search).has('canvas') ? Phaser.CANVAS : Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#05070d',
    scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
    // Our own sound module plays everything; a second audio context from Phaser would
    // only compete with it for Safari's audio unlock.
    audio: { noAudio: true },
    scene: [new GameScene(connection, (v) => void notificationSettings.open(v.id, v.hostId === v.you))],
  });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) return;
  saveName(name);
  button.disabled = true;
  errorBox.textContent = '';
  try {
    if (gameId) {
      await enterGame(gameId, name);
    } else {
      const id = await createGame();
      const url = new URL(location.href);
      url.searchParams.set('game', id);
      history.replaceState(null, '', url);
      await enterGame(id, name);
    }
  } catch (err) {
    setStatus('');
    lobby.classList.add('show');
    errorBox.textContent = err instanceof Error ? err.message : String(err);
    button.disabled = false;
  }
});

async function boot() {
  if (!gameId) {
    showLobby('Start a new game and send the link to your friends.', 'Create game');
    return;
  }
  setStatus('Connecting to the game server…');
  const slow = setTimeout(() => setStatus(`Still waiting for the game server at ${serverUrl}. Is it running (npm run dev)?`), 6000);
  try {
    const game = await fetchGame(gameId).finally(() => clearTimeout(slow));
    setStatus('');
    if (!game) {
      history.replaceState(null, '', location.pathname);
      showLobby('That game does not exist. Start a new one?', 'Create game');
      return;
    }
    const name = savedName();
    // Anyone who has played before goes straight in; the server knows their seat by their browser id.
    if (name) {
      try {
        await enterGame(gameId, name);
      } catch (err) {
        setStatus('');
        showLobby('Could not join the game. Try again?', 'Join game');
        errorBox.textContent = err instanceof Error ? err.message : String(err);
      }
      return;
    }
    const who = game.players.map((p) => p.name).join(', ') || 'nobody yet';
    showLobby(
      game.status === 'lobby' ? `Join this game. Waiting in the lobby: ${who}.` : 'This game has started; you can watch.',
      game.status === 'lobby' ? 'Join game' : 'Watch game',
    );
  } catch (err) {
    setStatus('');
    showLobby('Start a new game and send the link to your friends.', 'Create game');
    errorBox.textContent = `Couldn't reach the game server at ${serverUrl}: ${err instanceof Error ? err.message : String(err)}`;
  }
}

void boot();
