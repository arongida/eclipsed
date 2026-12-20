import Phaser from 'phaser';
import { createGame, fetchGame, GameConnection, saveName, savedName } from './net';
import { NotificationSettings } from './notifications';
import { GameScene } from './scenes/GameScene';

const lobby = document.getElementById('lobby') as HTMLDivElement;
const form = document.getElementById('lobby-form') as HTMLFormElement;
const nameInput = document.getElementById('name') as HTMLInputElement;
const button = document.getElementById('lobby-button') as HTMLButtonElement;
const text = document.getElementById('lobby-text') as HTMLParagraphElement;
const errorBox = document.getElementById('lobby-error') as HTMLDivElement;

const gameId = new URLSearchParams(location.search).get('game');
const notificationSettings = new NotificationSettings();

function showLobby(message: string, buttonLabel: string) {
  text.textContent = message;
  button.textContent = buttonLabel;
  nameInput.value = savedName();
  lobby.classList.add('show');
  nameInput.focus();
}

async function enterGame(id: string, name: string) {
  const connection = await GameConnection.join(id, name);
  lobby.classList.remove('show');
  new Phaser.Game({
    type: Phaser.WEBGL,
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
    errorBox.textContent = err instanceof Error ? err.message : String(err);
    button.disabled = false;
  }
});

async function boot() {
  if (!gameId) {
    showLobby('Start a new game and send the link to your friends.', 'Create game');
    return;
  }
  try {
    const game = await fetchGame(gameId);
    if (!game) {
      history.replaceState(null, '', location.pathname);
      showLobby('That game does not exist. Start a new one?', 'Create game');
      return;
    }
    const name = savedName();
    // Anyone who has played before goes straight in; the server knows their seat by their browser id.
    if (name) {
      await enterGame(gameId, name);
      return;
    }
    const who = game.players.map((p) => p.name).join(', ') || 'nobody yet';
    showLobby(
      game.status === 'lobby' ? `Join this game. Waiting in the lobby: ${who}.` : 'This game has started; you can watch.',
      game.status === 'lobby' ? 'Join game' : 'Watch game',
    );
  } catch (err) {
    showLobby('Start a new game and send the link to your friends.', 'Create game');
    errorBox.textContent = err instanceof Error ? err.message : String(err);
  }
}

void boot();
