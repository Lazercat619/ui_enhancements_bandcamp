// Scrobbling to Last.fm (docs/plan-scrobbling.md), background side: the Player tab says what
// plays ("scrobble:nowPlaying") and what has been listened to enough ("scrobble:add"); this sends
// them with the session key the hub got when you connected (shared/scrobble.js). Scrobbles that
// can't be sent wait in storage.local "scrobbleQueue" and are sent with the next one, at startup,
// and every 15 minutes while any wait. Now playing isn't retried.
// Nothing is sent unless scrobbling is on in the hub, you're connected, and (Firefox) the optional
// data permission is still granted: it can be taken back in about:addons.
(() => {
  const ALARM = "scrobble-retry";
  let sending = Promise.resolve(); // one send at a time: the queue is read and written whole

  // Firefox's built-in data consent: optional categories are granted only on request, and the
  // user can take them back. A browser without it (Chrome, or a key it doesn't know) has nothing
  // to ask: only the host permission counts there.
  async function permitted() {
    const origins = await browser.permissions.contains({ origins: Scrobble.ORIGINS }).catch(() => false);
    if (!origins || Platform.isChrome) return origins;
    try {
      return await browser.permissions.contains({ data_collection: Scrobble.DATA_COLLECTION });
    } catch {
      return true; // no built-in data consent in this Firefox
    }
  }

  // The session key, or null when nothing should be sent.
  async function session() {
    if (!Scrobble.available()) return null;
    const all = await Toolkit.load();
    if (!all.scrobbling?.enabled) return null;
    const { [Scrobble.SESSION_KEY]: s = null } = await browser.storage.local.get(Scrobble.SESSION_KEY);
    if (!s?.key) return null;
    return (await permitted()) ? s : null;
  }

  async function setStatus(changes) {
    const { [Scrobble.STATUS_KEY]: old = {} } = await browser.storage.local.get(Scrobble.STATUS_KEY);
    await browser.storage.local.set({ [Scrobble.STATUS_KEY]: { ...old, ...changes, at: Date.now() } });
  }

  // What an error means for the account (the queue is handled by the caller).
  async function handleError(err) {
    if (err.kind === "session") {
      // Revoked on last.fm (Settings → Applications): forget it, the hub says to connect again.
      await browser.storage.local.remove(Scrobble.SESSION_KEY);
      await setStatus({ error: "Last.fm ended this connection. Connect again to go on scrobbling.", kind: "session" });
    } else if (err.kind === "key") {
      await setStatus({ error: `Last.fm refused this extension's API key: ${err.message}`, kind: "key" });
    } else {
      await setStatus({ error: err.message, kind: err.kind });
    }
  }

  async function nowPlaying(play) {
    const s = await session();
    if (!s || !play) return { ok: false };
    try {
      await Scrobble.call("track.updateNowPlaying", Scrobble.nowPlayingParams(play), { sk: s.key });
      return { ok: true };
    } catch (err) {
      if (err.kind === "session" || err.kind === "key") await handleError(err);
      return { error: err.message };
    }
  }

  async function readQueue() {
    const { [Scrobble.QUEUE_KEY]: queue = [] } = await browser.storage.local.get(Scrobble.QUEUE_KEY);
    return queue;
  }
  async function writeQueue(queue) {
    if (queue.length) {
      await browser.storage.local.set({ [Scrobble.QUEUE_KEY]: queue });
      browser.alarms.create(ALARM, { periodInMinutes: 15 });
    } else {
      await browser.storage.local.remove(Scrobble.QUEUE_KEY);
      await browser.alarms.clear(ALARM);
    }
  }

  // Sends what waits, 50 at a time, oldest first. Stops at the first batch that fails for a
  // reason that may pass (it stays queued); a batch Last.fm will never accept is dropped.
  async function flush() {
    let queue = Scrobble.prune(await readQueue());
    const s = await session();
    if (!s) return writeQueue(queue); // kept until you're connected again (or a day passes)
    let sent = 0;
    while (queue.length) {
      const batch = queue.slice(0, Scrobble.BATCH);
      try {
        const answer = await Scrobble.call("track.scrobble", Scrobble.batchParams(batch), { sk: s.key });
        sent += Number(answer?.scrobbles?.["@attr"]?.accepted ?? batch.length);
        queue = queue.slice(batch.length);
      } catch (err) {
        await handleError(err);
        if (err.kind === "drop") {
          queue = queue.slice(batch.length);
          continue;
        }
        break;
      }
    }
    await writeQueue(queue);
    if (sent) {
      const { [Scrobble.STATUS_KEY]: old = {} } = await browser.storage.local.get(Scrobble.STATUS_KEY);
      await setStatus({ sent: (old.sent ?? 0) + sent, lastSent: Date.now(), ...(queue.length ? {} : { error: null, kind: null }) });
    }
  }
  const flushNow = () => (sending = sending.then(flush, flush).catch(() => {}));

  async function add(play) {
    if (!play || !(await session())) return { ok: false };
    sending = sending.then(async () => writeQueue(Scrobble.enqueue(await readQueue(), play))).catch(() => {});
    await flushNow();
    return { ok: true };
  }

  Platform.onMessage((message) => {
    if (message?.type === "scrobble:nowPlaying") return nowPlaying(message.play);
    if (message?.type === "scrobble:add") return add(message.play);
    if (message?.type === "scrobble:flush") return flushNow().then(() => ({ ok: true }));
    return undefined;
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) flushNow();
  });
  browser.runtime.onStartup.addListener(() => flushNow());
})();
