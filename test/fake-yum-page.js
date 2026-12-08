// A stand-in for the parts of Bandcamp's redeem page that yum-main.js uses: a Knockout view
// model on #code-input and jQuery's ajaxComplete event. It never contacts Bandcamp.
// It follows the page script's behaviour, including its quirk that a failed request leaves
// the code box showing "check" (valid).
(() => {
  const PATTERN = /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/;
  const handlers = new Set();

  function observable(initial) {
    let value = initial;
    const subscribers = [];
    const obs = (...args) => {
      if (!args.length) return value;
      if (args[0] === value) return;
      value = args[0];
      subscribers.forEach((fn) => fn(value));
    };
    obs.subscribe = (fn) => subscribers.push(fn);
    return obs;
  }

  // What the fake server says about each code. Anything not listed is "promo_not_found".
  // "@network" fails the request; "@silent" never answers.
  window.fakeYum = {
    answers: {},
    requests: [],
    submits: 0, // times the Redeem button was pressed
  };

  const field = { value: observable(""), state: observable(""), errorKey: observable("") };
  field.value.subscribe(() => field.errorKey(""));
  field.value.subscribe((code) => {
    if (!PATTERN.test(code)) { field.state(""); return; }
    field.state("loading");
    fakeYum.requests.push(code);
    const answer = fakeYum.answers[code] ?? "invalid.promo_not_found";
    if (answer === "@silent") return;
    const respond = (status, body) => {
      const xhr = { status, responseText: JSON.stringify(body) };
      const settings = { url: "/api/codes/1/verify", data: JSON.stringify({ code, crumb: "x" }) };
      // Like the page: update the view model first, then jQuery fires ajaxComplete.
      if (body.error !== "invalid_crumb") {
        if (body.ok) { field.state("check"); }
        else if (body.errors) { field.errorKey(body.errors[0].reason); field.state(""); }
        else { field.state("check"); } // the page's quirk on failed requests
      }
      handlers.forEach((fn) => fn({}, xhr, settings));
    };
    setTimeout(() => {
      respond(403, { error: "invalid_crumb", crumb: "x" }); // first try has no crumb, like the real page
      setTimeout(() => {
        if (answer === "@network") respond(0, { ok: false });
        else if (answer === "ok") respond(200, { ok: true });
        else respond(200, { ok: false, errors: [{ field: "code", reason: answer }] });
      }, 10);
    }, 10);
  });

  // /yum?code=… pages for the album lookup: fakeYum.pages[code] is the HTML to serve.
  // Every request is logged in fakeYum.pageRequests. Other addresses go to the real fetch.
  fakeYum.pages = {};
  fakeYum.pageRequests = [];
  fakeYum.players = {};
  fakeYum.playerRequests = [];
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(String(input), location.href);
    // Embedded player pages: fakeYum.players["album=123"] is the album page they link back to.
    const player = url.pathname.match(/^\/EmbeddedPlayer\/((?:album|track)=\d+)\//);
    if (player) {
      fakeYum.playerRequests.push(player[1]);
      const linkback = fakeYum.players[player[1]];
      const tracks = player[1].startsWith("album") ? [1, 2, 3].map((n) => ({ title: `T${n}` })) : [{ title: "T" }];
      const data = JSON.stringify({ album_title: "x", linkback, tracks }).replace(/"/g, "&quot;");
      return Promise.resolve(new Response(linkback ? `<div id="player" data-player-data="${data}"></div>` : "gone",
        { status: linkback ? 200 : 404, headers: { "Content-Type": "text/html" } }));
    }
    if (url.pathname !== "/yum") return realFetch(input, init);
    const code = url.searchParams.get("code");
    fakeYum.pageRequests.push(code);
    const html = fakeYum.pages[code];
    const response = new Response(html ?? "not found", { status: html ? 200 : 404, headers: { "Content-Type": "text/html" } });
    Object.defineProperty(response, "url", { value: "https://bandcamp.com/add_to_collection?bounce=x" });
    return Promise.resolve(response);
  };
  fakeYum.setLoggedIn = (loggedIn) => {
    let footer = document.querySelector("page-footer");
    if (!footer) footer = document.body.appendChild(document.createElement("page-footer"));
    footer.setAttribute("page-context", JSON.stringify({ identity: { isLoggedIn: loggedIn } }));
  };

  window.ko = { dataFor: (el) => (el.id === "code-input" ? { code: field } : undefined) };
  window.jQuery = () => ({
    on: (_name, fn) => handlers.add(fn),
    off: (_name, fn) => handlers.delete(fn),
  });
})();
