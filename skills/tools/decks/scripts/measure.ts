import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

type Pass = { label: string; width: number; height: number; folded: boolean };
type Reply = Record<string, unknown>;
type Pending = {
  resolve: (reply: Reply) => void;
  reject: (error: Error) => void;
};
type Message = {
  id?: number;
  result?: unknown;
  error?: { message: string };
  method?: string;
};

const passes: Pass[] = [
  { label: "1440x900", width: 1440, height: 900, folded: false },
  { label: "1100x700", width: 1100, height: 700, folded: false },
  { label: "1440x900 folded", width: 1440, height: 900, folded: true },
];

export class Connection {
  private socket: WebSocket;
  private nextId = 0;
  private pending = new Map<number, Pending>();
  private waiters = new Map<string, Pending>();
  private failure: Error | null = null;

  private constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.addEventListener("message", (event: MessageEvent<unknown>) =>
      this.receive(event),
    );
    this.socket.addEventListener("close", () =>
      this.abort(new Error("DevTools connection closed")),
    );
    this.socket.addEventListener("error", () =>
      this.abort(new Error("DevTools connection failed")),
    );
  }

  private abort(error: Error): void {
    this.failure = error;
    this.pending.forEach((pending) => pending.reject(error));
    this.waiters.forEach((waiter) => waiter.reject(error));
    this.pending.clear();
    this.waiters.clear();
  }

  private alive(): Error | null {
    return (
      this.failure ??
      (this.socket.readyState === WebSocket.OPEN
        ? null
        : new Error("DevTools connection is closing"))
    );
  }

  static async open(url: string): Promise<Connection> {
    const connection = new Connection(url);
    await new Promise<void>((done, fail) => {
      connection.socket.addEventListener("open", () => done());
      connection.socket.addEventListener("error", () =>
        fail(new Error("cannot connect to " + url)),
      );
    });
    return connection;
  }

  private receive(event: MessageEvent<unknown>): void {
    const message = JSON.parse(String(event.data)) as Message;
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve((message.result ?? {}) as Reply);
      return;
    }
    const waiter = message.method
      ? this.waiters.get(message.method)
      : undefined;
    if (!message.method || !waiter) return;
    this.waiters.delete(message.method);
    waiter.resolve({});
  }

  send(method: string, params: Reply = {}): Promise<Reply> {
    const dead = this.alive();
    if (dead) return Promise.reject(dead);
    const id = ++this.nextId;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise<Reply>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  event(method: string): Promise<void> {
    const dead = this.alive();
    if (dead) return Promise.reject(dead);
    return new Promise<void>((done, fail) => {
      this.waiters.set(method, { resolve: () => done(), reject: fail });
    });
  }

  close(): void {
    this.socket.close();
  }
}

const pause = (ms: number): Promise<void> =>
  new Promise<void>((done) => setTimeout(done, ms));

export function findChrome(): string {
  const explicit = process.env.CHROME;
  if (explicit) {
    if (!existsSync(explicit))
      throw new Error("CHROME is not a file: " + explicit);
    return explicit;
  }
  const mac = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ].find((candidate) => existsSync(candidate));
  if (mac) return mac;
  for (const command of [
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
  ]) {
    const which = spawnSync("which", [command], { encoding: "utf8" });
    if (which.status === 0) return which.stdout.trim();
  }
  throw new Error("Chrome not found: set CHROME=/path/to/chrome");
}

function launch(
  chrome: string,
  profile: string,
): { child: ChildProcess; endpoint: Promise<string> } {
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let log = "";
  const endpoint = new Promise<string>((done, fail) => {
    const timer = setTimeout(
      () => fail(new Error("Chrome gave no DevTools endpoint in 15s")),
      15000,
    );
    const succeed = (url: string): void => {
      clearTimeout(timer);
      done(url);
    };
    const crash = (reason: string): void => {
      clearTimeout(timer);
      fail(new Error(reason + ": " + log.slice(-400)));
    };
    child.stderr?.on("data", (chunk: Buffer) => {
      log += chunk.toString();
      const match = log.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) succeed(match[1]);
    });
    child.on("exit", (code) => crash("Chrome exited with code " + code));
  });
  return { child, endpoint };
}

async function evaluate<T>(page: Connection, expression: string): Promise<T> {
  const reply = await page.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  const details = reply.exceptionDetails as { text?: string } | undefined;
  if (details) throw new Error("page script failed: " + (details.text ?? "?"));
  return (reply.result as { value: T }).value;
}

const measureInPage = String.raw`
  function (final) {
    var problems = [];
    var slide = document.querySelector('.slide.is-live');
    if (!slide) return ['no live slide'];
    var box = slide.getBoundingClientRect();
    var probe = document.createElement('span');
    probe.style.fontSize = 'var(--fs-body)';
    slide.appendChild(probe);
    var bodyFont = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    var chromeFont = parseFloat(getComputedStyle(document.body).fontSize);
    if (bodyFont - chromeFont < 3) problems.push('text scale probe off: ' + bodyFont + 'px vs chrome ' + chromeFont + 'px');
    var deckBox = document.getElementById('deck').getBoundingClientRect();
    if (Math.abs(box.left - deckBox.left) > 1 || Math.abs(box.width - deckBox.width) > 1) problems.push('live slide offset: ' + Math.round(box.left) + ' vs deck ' + Math.round(deckBox.left) + ', width ' + Math.round(box.width) + ' vs ' + Math.round(deckBox.width));
    var wall = slide.querySelector('.wall');
    if (!wall) problems.push('wall is missing');
    else {
      var wallFont = parseFloat(getComputedStyle(wall).fontSize);
      var wallBox = wall.getBoundingClientRect();
      if (Math.abs(wallFont - chromeFont) > 0.5) problems.push('wall font ' + wallFont + 'px, chrome ' + chromeFont + 'px');
      if (Math.abs(wallBox.left - box.left) > 1 || Math.abs(wallBox.width - box.width) > 1)
        problems.push('wall box ' + Math.round(wallBox.width) + 'px, slide ' + Math.round(box.width) + 'px');
    }
    var shown = function (el) {
      if (el.matches('.q')) return getComputedStyle(el).visibility === 'visible';
      var found = false;
      var walk = function (node, inherited) {
        if (found) return;
        var opacity = inherited * parseFloat(getComputedStyle(node).opacity);
        if (opacity < 0.05) return;
        if (node.children.length === 0) { found = true; return; }
        Array.prototype.forEach.call(node.children, function (child) { walk(child, opacity); });
      };
      walk(el, 1);
      return found;
    };
    var labelOf = function (el) {
      return el.tagName.toLowerCase() + (el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    };
    var opacityOf = function (el) {
      var product = 1;
      for (var node = el; node && node !== slide; node = node.parentElement) product *= parseFloat(getComputedStyle(node).opacity);
      return product;
    };
    var inside = function (r) {
      return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    };
    var edge = box.left + parseFloat(getComputedStyle(slide).paddingLeft);
    var visible = [];
    Array.prototype.forEach.call(slide.children, function (el) {
      if (el.matches('.wallbox')) return;
      if (!shown(el)) return;
      var r = el.getBoundingClientRect();
      if (!inside(r)) problems.push(labelOf(el) + ' outside the slide: ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      if (Math.abs(r.left - edge) > 1) problems.push(labelOf(el) + ' not at the reading edge: ' + Math.round(r.left) + ' vs ' + Math.round(edge));
      visible.push({ el: el, r: r });
    });
    Array.prototype.forEach.call(slide.querySelectorAll('pre:not(.wallbox *)'), function (el) {
      var font = parseFloat(getComputedStyle(el).fontSize);
      if (font < bodyFont * 0.7 || font > bodyFont * 1.01) problems.push('pre font ' + font + 'px after fit, text ' + bodyFont + 'px');
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) problems.push('pre content clipped, fit did not run');
    });
    Array.prototype.forEach.call(slide.querySelectorAll('ul.chain'), function (el) {
      var font = parseFloat(getComputedStyle(el).fontSize);
      if (font < bodyFont * 0.7 || font > bodyFont * 1.01) problems.push('chain font ' + font + 'px after fit, text ' + bodyFont + 'px');
      if (el.scrollWidth > el.clientWidth + 1) problems.push('chain wider than the column, fit did not run');
    });
    var replica = Array.prototype.filter.call(visible, function (v) { return v.el.matches('.answer'); })[0];
    visible.forEach(function (v) {
      if (v === replica) return;
      var o = opacityOf(v.el);
      if (replica && o > 0.3) problems.push('not dimmed under the replica: ' + labelOf(v.el));
      if (!replica && o < 0.95) problems.push('dimmed without the replica: ' + labelOf(v.el));
    });
    if (final) {
      var last = 0;
      Array.prototype.forEach.call(slide.querySelectorAll('[class]'), function (el) {
        (el.className.match(/\bs\d+\b/g) || []).forEach(function (token) { last = Math.max(last, Number(token.slice(1))); });
      });
      Array.prototype.forEach.call(slide.querySelectorAll('[class*="s"]'), function (el) {
        if (el.classList.contains('s' + last) && opacityOf(el) < 0.05) problems.push('last step does not show ' + labelOf(el));
      });
    }
    for (var i = 0; i < visible.length; i++)
      for (var j = i + 1; j < visible.length; j++) {
        var a = visible[i], b = visible[j];
        if (a.el.matches('.answer') || b.el.matches('.answer')) continue;
        var w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        var h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 1 && h > 1) problems.push(labelOf(a.el) + ' overlaps ' + labelOf(b.el));
      }
    return problems;
  }
`;

async function stop(child: ChildProcess, profile: string): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await Promise.race([once(child, "exit"), pause(3000)]);
  }
  rmSync(profile, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  });
}

const keys: Record<string, { code: string; keyCode: number }> = {
  Home: { code: "Home", keyCode: 36 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
};

async function press(page: Connection, key: string): Promise<void> {
  const { code, keyCode } = keys[key];
  await page.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
  });
  await page.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
  });
}

function reached(slug: string, step: number): string {
  return (
    "new Promise(function (done) { var started = Date.now(); (function tick() {" +
    " var live = document.querySelector('.slide.is-live');" +
    " if (live && live.dataset.slug === '" +
    slug +
    "' && live.dataset.step === '" +
    step +
    "') return done(true);" +
    " if (Date.now() - started > 3000) return done(false); setTimeout(tick, 10); })(); })"
  );
}

async function sweep(page: Connection, pass: Pass): Promise<string[]> {
  const problems: string[] = [];
  const plan = await evaluate<{ slug: string; steps: number }[]>(
    page,
    "Array.prototype.map.call(document.querySelectorAll('section'), function (s) { return { slug: s.dataset.slug, steps: +s.dataset.steps }; })",
  );
  await press(page, "Home");
  for (const slide of plan) {
    for (let step = 0; step < slide.steps; step++) {
      if (slide !== plan[0] || step > 0) await press(page, "ArrowRight");
      if (!(await evaluate<boolean>(page, reached(slide.slug, step))))
        throw new Error("navigation did not reach " + slide.slug + "/" + step);
      const found = await evaluate<string[]>(
        page,
        "(" + measureInPage + ")(" + (step === slide.steps - 1) + ")",
      );
      found.forEach((problem) =>
        problems.push(
          pass.label + " " + slide.slug + "/" + step + ": " + problem,
        ),
      );
    }
  }
  return problems;
}

export type Session = {
  page: Connection;
  chrome: ChildProcess;
  profile: string;
  close(): Promise<void>;
};

export async function openPage(
  chrome: string = findChrome(),
): Promise<Session> {
  const profile = mkdtempSync(join(tmpdir(), "decks-measure-"));
  const running = launch(chrome, profile);
  try {
    const endpoint = await running.endpoint;
    const origin = endpoint.replace(/\/devtools\/browser\/.*$/, "");
    const launcher = await Connection.open(endpoint);
    const target = (
      await launcher.send("Target.createTarget", { url: "about:blank" })
    ).targetId as string;
    launcher.close();
    const page = await Connection.open(origin + "/devtools/page/" + target);
    return {
      page,
      chrome: running.child,
      profile,
      close: () => stop(running.child, profile),
    };
  } catch (error) {
    await stop(running.child, profile);
    throw error;
  }
}

async function sweepDeck(page: Connection, deck: string): Promise<string[]> {
  const problems: string[] = [];
  const loaded = page.event("Page.loadEventFired");
  await page.send("Page.enable");
  await page.send("Page.navigate", { url: encodeURI("file://" + deck) });
  await loaded;
  await evaluate<number>(
    page,
    "document.fonts.ready.then(function () { return 1; })",
  );
  let folded = false;
  for (const pass of passes) {
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: pass.width,
      height: pass.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (pass.folded !== folded) {
      await evaluate(page, "document.getElementById('fold').click()");
      folded = pass.folded;
    }
    await pause(500);
    problems.push(...(await sweep(page, pass)));
  }
  page.close();
  return problems;
}

export async function measureDeck(
  deck: string,
  chrome: string = findChrome(),
): Promise<string[]> {
  const target = resolve(deck);
  if (!existsSync(target)) throw new Error("deck not found: " + deck);
  const session = await openPage(chrome);
  try {
    return await sweepDeck(session.page, target);
  } finally {
    await session.close();
  }
}
