// 개발 모드 웹 서버 시작 (npm run dev 의 start:web)
// Electron 이 실제로 연 BackBoard 서버 포트를 기다렸다가 그 포트로 vite 를 띄움:
//   Windows 가 7777 을 예약 포트 범위(Hyper-V · WSL)에 넣으면 Electron 은 다음 빈 포트를 쓰는데,
//   프록시(BACKBOARD_PORT)와 클라이언트 WebSocket(VITE_BACKBOARD_PORT)이 7777 에 묶여 있으면 화면이 비어 버림
const fs = require('fs');
const net = require('net');
const path = require('path');
const {spawn} = require('child_process');

const root = path.join(__dirname, '..');
const portFile = path.join(root, 'node_modules', '.backboard-dev-port');

// 포트에 실제로 서버가 떠 있는지 (지난 실행이 남긴 파일이면 접속이 안 됨)
function isListening(port) {
    return new Promise((resolve) => {
        const socket = net.connect(port, '127.0.0.1');
        socket.once('connect', () => {
            socket.destroy();
            resolve(true);
        });
        socket.once('error', () => resolve(false));
    });
}

async function waitForServerPort() {
    let notified = false;

    for (;;) {
        let port = 0;
        try {
            port = parseInt(fs.readFileSync(portFile, 'utf8'), 10);
        } catch {
            // 아직 파일 없음
        }

        if (port > 0 && await isListening(port)) {
            return port;
        }

        if (!notified) {
            console.log('BackBoard 서버 포트를 기다리는 중...');
            notified = true;
        }

        await new Promise((resolve) => setTimeout(resolve, 200));
    }
}

waitForServerPort().then((port) => {
    console.log(`BackBoard 서버 포트: ${port}`);

    const vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'Configs/vite.config.ts'], {
        cwd: root,
        stdio: 'inherit',
        env: {...process.env, BACKBOARD_PORT: String(port), VITE_BACKBOARD_PORT: String(port)}
    });

    vite.on('exit', (code) => process.exit(code ?? 0));

    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.on(signal, () => vite.kill(signal));
    }
});
