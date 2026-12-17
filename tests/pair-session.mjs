// The real negotiation, SDP compression and answer crypto run here. Peers,
// sockets and HTTP are local doubles so ICE and delivery can finish in either order.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createPairingSession } from "../web/remote/session.js";
import { parseVit2 } from "../web/remote/signal.js";

const deck = "https://deck.example";
const service = "https://controller.example";
const controllerURL = service + "/vit/remote/";
const first = "https://first.example", second = "https://second.example";
const sdp = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:0 1 udp 1 local 1 typ host\r\n";
const room = { room: "a".repeat(64), token: "t".repeat(22) };

class Peer extends EventTarget {
  iceGatheringState = "complete";
  remote = new Promise(resolve => { this.received = resolve; });
  createDataChannel(label) { return this[label] = {}; }
  async createOffer() { return { type: "offer", sdp }; }
  async createAnswer() { return { type: "answer", sdp }; }
  async setLocalDescription(description) { this.localDescription = description; }
  async setRemoteDescription(description) { this.remoteDescription = description; this.received(); }
  close() { this.closed = true; }
}

function fixture(t, { ready = true, signals = [first, second], post, registry } = {}) {
  const peers = [], sockets = [], requests = [];
  const browser = {
    location: new URL(deck),
    RTCPeerConnection: class extends Peer {
      constructor() { super(); peers.push(this); }
    },
    WebSocket: class {
      constructor(url) {
        sockets.push(this);
        this.url = url;
        if (ready) queueMicrotask(() => this.receive(room));
      }
      receive(data) { return this.onmessage({ data: JSON.stringify(data) }); }
      close() { this.closed = true; this.onclose(); }
    },
    async fetch(url, init) {
      requests.push({ url, ...init });
      if (init.method === "POST") return post(url, init);
      return registry ? registry(init) : Response.json({ schema: 1, signals });
    },
  };
  for (const [name, value] of Object.entries(browser)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  function attempt(host, address = controllerURL) {
    globalThis.location = new URL(host ? deck : address);
    const state = { codes: [], errors: [], opened: 0, connecting: 0, invalid: 0 };
    const session = createPairingSession({
      host, controllerURL: address,
      onOpen() { state.opened++; },
      onConnecting() { state.connecting++; },
      onCode(text, signaling) { state.codes.push({ text, signaling }); },
      onInvalid() { state.invalid++; },
      onError(error) { state.errors.push(error); },
    });
    t.after(session.close);
    return { session, peer: peers.at(-1), state };
  }
  return { attempt, sockets, requests };
}

test("HTML and redirects are not delivery receipts, only a direct 204 is", async t => {
  const responses = [
    new Response("<html>sign in</html>"),
    { status: 204, redirected: true },
    new Response(null, { status: 204 }),
  ];
  const { attempt, requests, sockets } = fixture(t, { post: () => responses.shift() });
  const mac = attempt(true);
  await mac.session.start();
  const offer = mac.state.codes[0];
  assert.equal(offer.signaling, true);
  assert.equal(parseVit2(offer.text).room, room.room);
  const phone = attempt(false, offer.text);
  await phone.session.start();
  await phone.session.accept(location.hash.slice(1));
  const endpoint = "/api/signal/" + room.room;
  assert.deepEqual(requests.map(r => r.url), [
    service + "/vit/registry.json", service + "/vit/registry.json",
    first + endpoint, second + endpoint, service + endpoint,
  ]);
  // Host discovery crosses origins. Controller discovery can use its login.
  for (const request of requests) {
    assert.equal(request.credentials, "same-origin");
    assert.equal(request.redirect, "error");
    assert.equal(request.referrerPolicy, "no-referrer");
  }
  assert.deepEqual(phone.state.codes, []);
  assert.deepEqual(phone.state.errors, []);
  assert.equal(phone.state.connecting, 1);
  // A relay closes immediately after forwarding. Decryption may finish later.
  const delivery = sockets[0].receive(JSON.parse(requests.at(-1).body));
  sockets[0].close();
  await delivery;
  await mac.peer.remote;
  assert.equal(mac.peer.remoteDescription.type, "answer");
});

for (const status of [200, 429]) {
  test(`all POST requests return ${status} and the reply still pairs by QR`, async t => {
    const { attempt, requests, sockets } = fixture(t, { post: () => new Response("unavailable", { status }) });
    const mac = attempt(true);
    await mac.session.start();
    const phone = attempt(false);
    await phone.session.start();
    await phone.session.accept("invalid");
    assert.equal(phone.state.invalid, 1);
    await phone.session.accept(mac.state.codes[0].text);
    assert.equal(requests.filter(r => r.method === "POST").length, 3);
    const reply = phone.state.codes[0];
    assert.equal(reply.signaling, false);
    assert.match(reply.text, /^vit1:answer:/);
    await mac.session.accept(reply.text);
    assert.equal(mac.peer.remoteDescription.type, "answer");
    assert.equal(sockets[0].closed, true);
    assert.deepEqual(mac.state.errors, []);
  });
}

for (const ready of [false, true]) {
  test(`ICE failure closes the ${ready ? "ready" : "pending"} room`, async t => {
    const { attempt, sockets } = fixture(t, { ready });
    const mac = attempt(true);
    mac.peer.iceGatheringState = "gathering";
    const started = mac.session.start();
    await setImmediate();
    assert.equal(sockets.length, 1);
    mac.peer.localDescription.sdp = "";
    mac.peer.iceGatheringState = "complete";
    mac.peer.dispatchEvent(new Event("icegatheringstatechange"));
    await started;
    assert.match(mac.state.errors[0].message, /No local address/);
    assert.equal(mac.peer.closed, true);
    assert.equal(sockets[0].closed, true);
    sockets[0].receive(room);
    assert.deepEqual(mac.state.codes, []);
    assert.equal(sockets.length, 1);
  });
}

test("cancelled peer, ICE and room events cannot change the replacement session", async t => {
  const { attempt, sockets } = fixture(t, { ready: false });
  const old = attempt(true);
  old.peer.iceGatheringState = "gathering";
  const started = old.session.start();
  await setImmediate();
  old.session.close();
  assert.equal(sockets[0].closed, true);
  const current = attempt(true);
  const restarting = current.session.start();
  await setImmediate();
  old.peer.vit.onopen();
  old.peer.vit.onclose();
  sockets[0].receive(room);
  sockets[1].receive(room);
  await Promise.all([started, restarting]);
  assert.equal(old.state.opened, 0);
  assert.deepEqual(old.state.errors, []);
  assert.deepEqual(old.state.codes, []);
  assert.equal(current.state.codes[0].signaling, true);
  assert.equal(sockets[1].closed, undefined);
  current.session.close();
  assert.equal(sockets[1].closed, true);
});

test("cancelling discovery ignores a late registry response", async t => {
  let finish;
  const { attempt, sockets, requests } = fixture(t, {
    registry: () => new Promise(resolve => { finish = resolve; }),
  });
  const mac = attempt(true);
  const started = mac.session.start();
  await setImmediate();
  mac.session.close();
  assert.equal(requests[0].signal.aborted, true);
  finish(Response.json({ schema: 1, signals: [first] }));
  await started;
  assert.deepEqual(sockets, []);
  assert.deepEqual(mac.state.codes, []);
});

test("a channel opening during a POST aborts delivery without showing a stale QR", async t => {
  let finish, started;
  const posting = new Promise(resolve => { started = resolve; });
  const { attempt, requests } = fixture(t, {
    post: () => new Promise(resolve => { finish = resolve; started(); }),
  });
  const mac = attempt(true);
  await mac.session.start();
  const phone = attempt(false);
  await phone.session.start();
  const accepting = phone.session.accept(mac.state.codes[0].text);
  await posting;
  phone.peer.vit.onopen();
  assert.equal(requests.at(-1).signal.aborted, true);
  finish(new Response(null, { status: 429 }));
  await accepting;
  assert.equal(phone.state.opened, 1);
  assert.deepEqual(phone.state.codes, []);
  assert.deepEqual(phone.state.errors, []);
  assert.equal(requests.filter(r => r.method === "POST").length, 1);
});
