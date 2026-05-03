const localVideo = document.querySelector("#localVideo");
const remoteGrid = document.querySelector("#remoteGrid");
const remotePlaceholder = document.querySelector("#remotePlaceholder");
const startButton = document.querySelector("#startButton");
const muteButton = document.querySelector("#muteButton");
const cameraButton = document.querySelector("#cameraButton");
const leaveButton = document.querySelector("#leaveButton");
const copyButton = document.querySelector("#copyButton");
const newRoomButton = document.querySelector("#newRoomButton");
const statusText = document.querySelector("#statusText");
const statusDot = document.querySelector("#statusDot");

function makeId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }

  const randomPart = Math.random().toString(36).slice(2);
  const timePart = Date.now().toString(36);
  return `${timePart}-${randomPart}`;
}

const peerId = makeId();
const pathRoomId = window.location.pathname.startsWith("/room/")
  ? window.location.pathname.split("/").filter(Boolean).at(-1)
  : null;
const roomId = pathRoomId || makeId().slice(0, 8);

let socket;
let localStream;
let knownPeers = [];

const peerConnections = new Map();
const remoteTiles = new Map();

if (!pathRoomId) {
  history.replaceState(null, "", `/room/${roomId}`);
}

const rtcConfig = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

function setStatus(message, connected = false) {
  statusText.textContent = message;
  statusDot.classList.toggle("connected", connected);
}

function setCallButtons(inCall) {
  muteButton.disabled = !inCall;
  cameraButton.disabled = !inCall;
  leaveButton.disabled = !inCall;
  startButton.disabled = inCall;
}

function send(payload) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function makeSocketUrl() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/${roomId}/${peerId}`;
}

function rememberPeer(nextPeerId) {
  if (nextPeerId !== peerId && !knownPeers.includes(nextPeerId)) {
    knownPeers = [...knownPeers, nextPeerId];
  }
}

function forgetPeer(nextPeerId) {
  knownPeers = knownPeers.filter((knownPeer) => knownPeer !== nextPeerId);
}

function shouldInitiate(targetPeerId) {
  return peerId > targetPeerId;
}

async function ensureLocalStream() {
  if (localStream) {
    return localStream;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "Camera needs HTTPS on phone. Use localhost on laptop, or open this room through an HTTPS tunnel."
    );
  }

  localStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      facingMode: "user",
    },
  });
  localVideo.srcObject = localStream;
  return localStream;
}

function updateRemotePlaceholder() {
  remotePlaceholder.classList.toggle("hidden", remoteTiles.size > 0);
}

function createRemoteTile(targetPeerId, stream) {
  let tile = remoteTiles.get(targetPeerId);
  if (tile) {
    tile.video.srcObject = stream;
    return tile;
  }

  const wrapper = document.createElement("div");
  wrapper.className = "video-wrap remote";
  wrapper.dataset.peerId = targetPeerId;

  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.srcObject = stream;

  const label = document.createElement("span");
  label.className = "video-label";
  label.textContent = `Peer ${remoteTiles.size + 1}`;

  wrapper.append(video, label);
  remoteGrid.append(wrapper);

  tile = { wrapper, video };
  remoteTiles.set(targetPeerId, tile);
  updateRemotePlaceholder();
  return tile;
}

function removeRemoteTile(targetPeerId) {
  const tile = remoteTiles.get(targetPeerId);
  if (tile) {
    tile.wrapper.remove();
    remoteTiles.delete(targetPeerId);
  }
  updateRemotePlaceholder();
}

function createPeerConnection(targetPeerId) {
  const existingConnection = peerConnections.get(targetPeerId);
  if (existingConnection) {
    return existingConnection;
  }

  const connection = new RTCPeerConnection(rtcConfig);
  peerConnections.set(targetPeerId, connection);

  localStream.getTracks().forEach((track) => {
    connection.addTrack(track, localStream);
  });

  connection.ontrack = (event) => {
    const [remoteStream] = event.streams;
    createRemoteTile(targetPeerId, remoteStream);
  };

  connection.onicecandidate = (event) => {
    if (event.candidate) {
      send({
        type: "ice-candidate",
        target: targetPeerId,
        candidate: event.candidate,
      });
    }
  };

  connection.onconnectionstatechange = () => {
    const state = connection.connectionState;
    if (state === "connected") {
      setStatus(`${remoteTiles.size || 1} peer connected. You are live.`, true);
    }
    if (state === "disconnected" || state === "failed" || state === "closed") {
      cleanupPeer(targetPeerId);
      setStatus("A peer disconnected. The room is still open.", true);
    }
  };

  return connection;
}

async function callPeer(targetPeerId) {
  if (!localStream || peerConnections.has(targetPeerId)) {
    return;
  }

  const connection = createPeerConnection(targetPeerId);
  const offer = await connection.createOffer();
  await connection.setLocalDescription(offer);
  send({ type: "offer", target: targetPeerId, description: connection.localDescription });
}

async function callKnownPeers() {
  const targets = knownPeers.filter((targetPeerId) => shouldInitiate(targetPeerId));
  await Promise.all(targets.map((targetPeerId) => callPeer(targetPeerId)));
}

async function handleOffer(message) {
  rememberPeer(message.from);
  await ensureLocalStream();

  const connection = createPeerConnection(message.from);
  await connection.setRemoteDescription(message.description);
  const answer = await connection.createAnswer();
  await connection.setLocalDescription(answer);
  send({ type: "answer", target: message.from, description: connection.localDescription });
  setCallButtons(true);
}

async function handleAnswer(message) {
  const connection = peerConnections.get(message.from);
  if (connection) {
    await connection.setRemoteDescription(message.description);
  }
}

async function handleIceCandidate(message) {
  const connection = peerConnections.get(message.from);
  if (connection && message.candidate) {
    await connection.addIceCandidate(message.candidate);
  }
}

function connectSocket() {
  socket = new WebSocket(makeSocketUrl());

  socket.addEventListener("open", () => {
    setStatus("Room is open. Start camera, then share the link.", true);
  });

  socket.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data);

    if (message.type === "room-ready") {
      knownPeers = message.peers.filter((nextPeerId) => nextPeerId !== peerId);
      if (knownPeers.length > 0) {
        setStatus(`${knownPeers.length} peer waiting. Start camera to connect.`, true);
      }
      if (localStream) {
        await callKnownPeers();
      }
    }

    if (message.type === "peer-joined") {
      rememberPeer(message.peerId);
      setStatus("A peer joined. Connecting when cameras are on.", true);
      if (localStream && shouldInitiate(message.peerId)) {
        await callPeer(message.peerId);
      }
    }

    if (message.type === "offer") {
      await handleOffer(message);
    }

    if (message.type === "answer") {
      await handleAnswer(message);
    }

    if (message.type === "ice-candidate") {
      await handleIceCandidate(message);
    }

    if (message.type === "peer-left") {
      forgetPeer(message.peerId);
      cleanupPeer(message.peerId);
      setStatus("Someone left. The room is still open.", true);
    }
  });

  socket.addEventListener("close", () => {
    setStatus("Room connection closed. Refresh to reconnect.");
  });
}

function cleanupPeer(targetPeerId) {
  const connection = peerConnections.get(targetPeerId);
  if (connection) {
    connection.close();
    peerConnections.delete(targetPeerId);
  }
  removeRemoteTile(targetPeerId);
}

function leaveCall() {
  for (const targetPeerId of peerConnections.keys()) {
    cleanupPeer(targetPeerId);
  }

  localStream?.getTracks().forEach((track) => track.stop());
  localStream = null;
  localVideo.srcObject = null;
  setCallButtons(false);
  setStatus("Camera stopped. You are still in the room.", true);
}

startButton.addEventListener("click", async () => {
  try {
    await ensureLocalStream();
    setCallButtons(true);
    setStatus("Camera is on. Connecting to peers.", true);
    await callKnownPeers();
  } catch (error) {
    setStatus(`Camera error: ${error.message}`);
  }
});

muteButton.addEventListener("click", () => {
  const [audioTrack] = localStream?.getAudioTracks() || [];
  if (!audioTrack) {
    return;
  }
  audioTrack.enabled = !audioTrack.enabled;
  muteButton.textContent = audioTrack.enabled ? "Mute" : "Unmute";
});

cameraButton.addEventListener("click", () => {
  const [videoTrack] = localStream?.getVideoTracks() || [];
  if (!videoTrack) {
    return;
  }
  videoTrack.enabled = !videoTrack.enabled;
  cameraButton.textContent = videoTrack.enabled ? "Camera off" : "Camera on";
});

leaveButton.addEventListener("click", leaveCall);

copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    copyButton.textContent = "Copied";
    setTimeout(() => {
      copyButton.textContent = "Copy link";
    }, 1200);
  } catch {
    setStatus("Copy is blocked here. Select the address bar and copy the link manually.", true);
  }
});

newRoomButton.addEventListener("click", async () => {
  const response = await fetch("/new-room");
  const { roomId: newRoomId } = await response.json();
  window.location.href = `/room/${newRoomId}`;
});

connectSocket();
