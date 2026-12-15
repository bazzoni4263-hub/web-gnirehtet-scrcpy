import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import net from 'net';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/tunnel' });

// 1. Start the native Gnirehtet relay server on port 31416
const relay = spawn('./bin/gnirehtet', ['relay'], { stdio: 'inherit' });
relay.on('error', (err) => console.error('Failed to start gnirehtet relay:', err));

// 2. Serve built frontend, gnirehtet.apk, and scrcpy-server
app.use(express.static(path.join(__dirname, 'dist')));

app.get('/gnirehtet.apk', (req, res) => {
  res.sendFile(path.join(__dirname, 'bin', 'gnirehtet.apk'));
});

app.get('/scrcpy-server', (req, res) => {
  res.sendFile(path.join(__dirname, 'bin', 'scrcpy-server'));
});

// 3. Bridge each incoming WebSocket reverse-tunnel stream to local TCP 31416
wss.on('connection', (ws) => {
  const tcpSocket = net.connect(31416, '127.0.0.1');

  ws.on('message', (data) => {
    if (tcpSocket.writable) tcpSocket.write(Buffer.from(data));
  });

  tcpSocket.on('data', (chunk) => {
    if (ws.readyState === ws.OPEN) ws.send(chunk);
  });

  const cleanup = () => {
    tcpSocket.destroy();
    ws.close();
  };

  ws.on('close', cleanup);
  ws.on('error', cleanup);
  tcpSocket.on('close', cleanup);
  tcpSocket.on('error', cleanup);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Web Gnirehtet & Scrcpy running on http://localhost:${PORT}`);
});
