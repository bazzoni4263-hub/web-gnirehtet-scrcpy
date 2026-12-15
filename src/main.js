import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import { AdbScrcpyClient, AdbScrcpyOptions2_1 } from '@yume-chan/adb-scrcpy';
import {
  DefaultServerPath,
  ScrcpyPointerId,
  AndroidMotionEventAction,
  AndroidMotionEventButton,
  AndroidKeyEventAction,
  AndroidKeyCode,
} from '@yume-chan/scrcpy';
import { WebCodecsVideoDecoder } from '@yume-chan/scrcpy-decoder-webcodecs';
import { ReadableStream } from '@yume-chan/stream-extra';

const addBtn = document.getElementById('addBtn');
const mirrorBtn = document.getElementById('mirrorBtn');
const stopMirrorBtn = document.getElementById('stopMirrorBtn');
const stopBtn = document.getElementById('stopBtn');
const logEl = document.getElementById('log');
const screenContainer = document.getElementById('scrcpy-container');

let activeAdb = null;
let scrcpyClient = null;
let videoDecoder = null;
let screenWidth = 0;
let screenHeight = 0;

function log(msg) {
  logEl.textContent += `[${new Date().toLocaleTimeString()}] ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
}

async function startGnirehtet(adb) {
  const pkgCheck = await adb.subprocess.spawnAndWaitLegacy(
    'pm list packages com.genymobile.gnirehtet'
  );
  if (!pkgCheck.stdout.includes('com.genymobile.gnirehtet')) {
    log('Installing gnirehtet.apk on device...');
    const apkResp = await fetch('/gnirehtet.apk');
    const apkBuffer = new Uint8Array(await apkResp.arrayBuffer());
    await adb.sync.write({
      filename: '/data/local/tmp/gnirehtet.apk',
      file: new ReadableStream({
        start(controller) {
          controller.enqueue(apkBuffer);
          controller.close();
        },
      }),
    });
    const installRes = await adb.subprocess.spawnAndWaitLegacy(
      'pm install -r /data/local/tmp/gnirehtet.apk'
    );
    log(`APK Install: ${installRes.stdout.trim()}`);
  } else {
    log('Gnirehtet APK already installed.');
  }

  log('Setting up Gnirehtet reverse tunnel...');
  const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${wsProtocol}//${location.host}/tunnel`;

  await adb.reverse.add('localabstract:gnirehtet', (socket) => {
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';

    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();

    ws.onopen = async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (ws.readyState === WebSocket.OPEN) ws.send(value);
        }
      } catch (_) {}
      ws.close();
    };

    ws.onmessage = async (event) => {
      try {
        await writer.write(new Uint8Array(event.data));
      } catch (_) {}
    };

    ws.onclose = () => {
      try { socket.close(); } catch (_) {}
    };
  });

  log('Starting Gnirehtet VPN (tap OK on phone if prompted)...');
  await adb.subprocess.spawnAndWaitLegacy(
    'am broadcast -a com.genymobile.gnirehtet.START -n com.genymobile.gnirehtet/.GnirehtetControlReceiver'
  );
  log('Reverse tethering active!');
}

function attachInputHandlers(renderer, client) {
  const sendTouch = (action, e) => {
    if (!client.controller || !screenWidth || !screenHeight) return;
    const rect = renderer.getBoundingClientRect();
    const x = Math.max(0, Math.min(screenWidth, Math.round(((e.clientX - rect.left) / rect.width) * screenWidth)));
    const y = Math.max(0, Math.min(screenHeight, Math.round(((e.clientY - rect.top) / rect.height) * screenHeight)));

    client.controller.injectTouch({
      action,
      pointerId: ScrcpyPointerId.Finger,
      pointerX: x,
      pointerY: y,
      videoWidth: screenWidth,
      videoHeight: screenHeight,
      pressure: action === AndroidMotionEventAction.Up ? 0 : 1,
      actionButton: AndroidMotionEventButton.Primary,
      buttons: action === AndroidMotionEventAction.Up ? 0 : AndroidMotionEventButton.Primary,
    });
  };

  let isPointerDown = false;

  renderer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    renderer.setPointerCapture(e.pointerId);
    isPointerDown = true;
    sendTouch(AndroidMotionEventAction.Down, e);
  });

  renderer.addEventListener('pointermove', (e) => {
    if (!isPointerDown) return;
    e.preventDefault();
    sendTouch(AndroidMotionEventAction.Move, e);
  });

  renderer.addEventListener('pointerup', (e) => {
    if (!isPointerDown) return;
    e.preventDefault();
    isPointerDown = false;
    sendTouch(AndroidMotionEventAction.Up, e);
  });

  window.addEventListener('keydown', (e) => {
    if (!client.controller || document.activeElement !== renderer) return;
    if (e.key === 'Backspace') {
      client.controller.injectKeyCode({
        action: AndroidKeyEventAction.Down,
        keyCode: AndroidKeyCode.Backspace,
        repeat: 0,
        metaState: 0,
      });
      client.controller.injectKeyCode({
        action: AndroidKeyEventAction.Up,
        keyCode: AndroidKeyCode.Backspace,
        repeat: 0,
        metaState: 0,
      });
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      client.controller.injectText(e.key);
    }
  });
}

async function startScrcpy(adb) {
  if (scrcpyClient) return;
  try {
    mirrorBtn.disabled = true;
    log('Pushing scrcpy-server to device...');
    const serverResp = await fetch('/scrcpy-server');
    const serverBuffer = new Uint8Array(await serverResp.arrayBuffer());

    await AdbScrcpyClient.pushServer(
      adb,
      new ReadableStream({
        start(controller) {
          controller.enqueue(serverBuffer);
          controller.close();
        },
      }),
      DefaultServerPath
    );

    log('Starting Scrcpy video & control session...');
    const options = new AdbScrcpyOptions2_1({
      audio: false,
      maxSize: 1024,
      bitRate: 4_000_000,
    });

    scrcpyClient = await AdbScrcpyClient.start(adb, DefaultServerPath, options);

    if (scrcpyClient.videoStream) {
      const { metadata, stream } = await scrcpyClient.videoStream;
      screenWidth = metadata.width || 720;
      screenHeight = metadata.height || 1600;

      videoDecoder = new WebCodecsVideoDecoder(metadata.codec);
      videoDecoder.sizeChanged(({ width, height }) => {
        screenWidth = width;
        screenHeight = height;
      });

      screenContainer.innerHTML = '';
      const renderer = videoDecoder.renderer;
      renderer.tabIndex = 0;
      screenContainer.appendChild(renderer);
      attachInputHandlers(renderer, scrcpyClient);

      stream.pipeTo(videoDecoder.writable).catch((err) => {
        log(`Video stream ended: ${err.message}`);
      });
    }

    stopMirrorBtn.disabled = false;
    log('Scrcpy screen mirroring active! Click/drag on the phone screen to control.');
  } catch (err) {
    log(`Scrcpy ERROR: ${err.message}`);
    mirrorBtn.disabled = false;
  }
}

async function stopScrcpy() {
  if (!scrcpyClient) return;
  try {
    await scrcpyClient.close();
  } catch (_) {}
  if (videoDecoder) {
    try { videoDecoder.dispose(); } catch (_) {}
    videoDecoder = null;
  }
  scrcpyClient = null;
  screenContainer.innerHTML = '<div class="placeholder">Scrcpy stopped</div>';
  stopMirrorBtn.disabled = true;
  if (activeAdb) mirrorBtn.disabled = false;
  log('Scrcpy stopped.');
}

addBtn.addEventListener('click', async () => {
  try {
    const Manager = AdbDaemonWebUsbDeviceManager.BROWSER;
    if (!Manager) {
      log('ERROR: WebUSB is not supported in this browser. Use Chrome or Edge.');
      return;
    }

    log('Requesting USB device...');
    const device = await Manager.requestDevice();
    if (!device) {
      log('No device selected.');
      return;
    }

    addBtn.disabled = true;
    log(`Connecting to ${device.name || device.serial}...`);
    const connection = await device.connect();

    log('Authenticating ADB (check phone screen for RSA prompt)...');
    const credentialStore = new AdbWebCredentialStore('WebGnirehtet');
    const transport = await AdbDaemonTransport.authenticate({
      serial: device.serial,
      connection,
      credentialStore,
    });

    activeAdb = new Adb(transport);
    log('ADB Connected!');

    await startGnirehtet(activeAdb);
    await startScrcpy(activeAdb);

    stopBtn.disabled = false;
  } catch (err) {
    log(`ERROR: ${err.message}`);
    addBtn.disabled = false;
  }
});

mirrorBtn.addEventListener('click', () => {
  if (activeAdb) startScrcpy(activeAdb);
});

stopMirrorBtn.addEventListener('click', () => {
  stopScrcpy();
});

stopBtn.addEventListener('click', async () => {
  if (!activeAdb) return;
  try {
    await stopScrcpy();
    log('Stopping Gnirehtet...');
    await activeAdb.subprocess.spawnAndWaitLegacy(
      'am broadcast -a com.genymobile.gnirehtet.STOP -n com.genymobile.gnirehtet/.GnirehtetControlReceiver'
    );
    await activeAdb.close();
    log('Disconnected.');
  } catch (err) {
    log(`Stop error: ${err.message}`);
  } finally {
    activeAdb = null;
    addBtn.disabled = false;
    mirrorBtn.disabled = true;
    stopMirrorBtn.disabled = true;
    stopBtn.disabled = true;
  }
});
