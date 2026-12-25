/**
 * On-screen controls and joystick support, added inside a game's frame.
 *
 * Games are written for the arrow keys and Space. On a tablet or touch screen
 * there is no keyboard, and a child with a USB joystick or gamepad has no way
 * in either. This script runs INSIDE the sandboxed frame (the game's CSP
 * already allows inline script and style) and turns both into the same key
 * presses the game listens for, so every game works without being rebuilt:
 *
 *   - a D-pad (arrows) and an A button (Space), shown on touch screens and
 *     behind a "🎮 Controls" switch everywhere else;
 *   - any connected gamepad: left stick or D-pad → arrows, A/B/X/Y → Space,
 *     Start → Enter.
 *
 * It touches nothing outside the frame and makes no network calls.
 */
const SCRIPT = `(function(){
if (window.__kaiPad) return; window.__kaiPad = 1;
var KEYS = {
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  a: { key: " ", code: "Space", keyCode: 32 },
  start: { key: "Enter", code: "Enter", keyCode: 13 }
};
var held = {};
/* Sensitivity: how many key presses a second a HELD button sends. Many games
   move one step per keydown, so a single tap barely moves the hero; holding
   the button repeats the key like a real keyboard does, and the player can
   tune how fast (1 = gentle, 10 = turbo). The Studio remembers the setting. */
var SPEEDS = [4, 8, 12, 18, 25, 32, 40, 50, 60, 75];
var speed = Math.max(1, Math.min(10, Number(window.__kaiSpeed) || 5));
var timers = {};
function send(type, name, repeat) {
  var k = KEYS[name]; if (!k) return;
  var ev = new KeyboardEvent(type, { key: k.key, code: k.code, bubbles: true, cancelable: true, repeat: !!repeat });
  try { Object.defineProperty(ev, "keyCode", { get: function(){ return k.keyCode; } }); Object.defineProperty(ev, "which", { get: function(){ return k.keyCode; } }); } catch (e) {}
  (document.activeElement || document.body || document).dispatchEvent(ev);
}
function press(name) {
  if (held[name]) return; held[name] = 1; send("keydown", name);
  if (name === "a" || name === "start") return; /* buttons fire once; directions repeat while held */
  var first = true;
  timers[name] = setInterval(function(){ if (!held[name]) return; send("keydown", name, !first); first = false; }, Math.round(1000 / SPEEDS[speed - 1]));
}
function release(name) { if (!held[name]) return; held[name] = 0; if (timers[name]) { clearInterval(timers[name]); timers[name] = 0; } send("keyup", name); }
function setSpeed(n) {
  speed = Math.max(1, Math.min(10, Math.round(Number(n) || 5)));
  for (var h in held) if (held[h] && timers[h]) { var nm = h; clearInterval(timers[nm]); timers[nm] = setInterval(function(){ if (held[nm]) send("keydown", nm, true); }, Math.round(1000 / SPEEDS[speed - 1])); }
  try { window.parent.postMessage({ type: "kai-pad-speed", value: speed }, "*"); } catch (e) {}
  if (speedLabel) speedLabel.textContent = "Speed " + speed;
  if (speedInput) speedInput.value = String(speed);
}

var css = document.createElement("style");
css.textContent = ".kai-pad{position:fixed;inset:auto 0 0 0;display:none;justify-content:space-between;align-items:flex-end;padding:10px 12px;pointer-events:none;z-index:2147483646;user-select:none;-webkit-user-select:none;touch-action:none}" +
  ".kai-pad.on{display:flex}" +
  ".kai-dpad{display:grid;grid-template-columns:repeat(3,48px);grid-template-rows:repeat(3,48px);gap:2px}" +
  ".kai-pad button{pointer-events:auto;border:0;border-radius:14px;background:rgba(255,255,255,.55);color:#1e1b4b;font:800 22px system-ui,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.25);touch-action:none;-webkit-tap-highlight-color:transparent}" +
  ".kai-pad button.down{background:rgba(196,181,253,.9)}" +
  ".kai-a{width:72px;height:72px;border-radius:50%!important;font-size:24px!important}" +
  ".kai-toggle{position:fixed;top:6px;right:6px;z-index:2147483647;border:0;border-radius:999px;padding:4px 10px;background:rgba(255,255,255,.75);color:#4c1d95;font:700 12px system-ui,sans-serif;cursor:pointer}" +
  ".kai-speed{position:fixed;top:6px;right:118px;z-index:2147483647;display:none;align-items:center;gap:6px;border-radius:999px;padding:3px 10px;background:rgba(255,255,255,.75);color:#4c1d95;font:700 12px system-ui,sans-serif}" +
  ".kai-speed.on{display:flex}.kai-speed input{width:90px;accent-color:#7c3aed}";
document.head.appendChild(css);

var pad = document.createElement("div");
pad.className = "kai-pad";
pad.innerHTML = '<div class="kai-dpad"><span></span><button data-k="up" aria-label="Up">▲</button><span></span>' +
  '<button data-k="left" aria-label="Left">◀</button><span></span><button data-k="right" aria-label="Right">▶</button>' +
  '<span></span><button data-k="down" aria-label="Down">▼</button><span></span></div>' +
  '<button class="kai-a" data-k="a" aria-label="Action (Space)">A</button>';
var toggle = document.createElement("button");
toggle.className = "kai-toggle";
toggle.type = "button";
var speedBox = document.createElement("label");
speedBox.className = "kai-speed";
speedBox.title = "How fast a held arrow moves things. Slide up if one tap barely moves your hero.";
speedBox.innerHTML = '<span class="kai-speed-label">Speed ' + speed + '</span><input type="range" min="1" max="10" step="1" value="' + speed + '" aria-label="Control speed">';
var speedLabel = speedBox.querySelector(".kai-speed-label");
var speedInput = speedBox.querySelector("input");
speedInput.addEventListener("input", function(){ setSpeed(speedInput.value); });
speedInput.addEventListener("pointerdown", function(e){ e.stopPropagation(); });

function setOn(on) { pad.classList.toggle("on", on); speedBox.classList.toggle("on", on); toggle.textContent = on ? "🎮 Hide controls" : "🎮 Controls"; }
var touch = false;
try { touch = window.matchMedia("(hover: none), (pointer: coarse)").matches; } catch (e) {}
toggle.addEventListener("click", function(){ setOn(!pad.classList.contains("on")); });

pad.querySelectorAll("button[data-k]").forEach(function(b){
  var name = b.getAttribute("data-k");
  function down(e){ e.preventDefault(); b.classList.add("down"); try { b.setPointerCapture(e.pointerId); } catch (x) {} press(name); }
  function up(e){ e.preventDefault(); b.classList.remove("down"); release(name); }
  b.addEventListener("pointerdown", down);
  b.addEventListener("pointerup", up);
  b.addEventListener("pointercancel", up);
  b.addEventListener("lostpointercapture", up);
  b.addEventListener("contextmenu", function(e){ e.preventDefault(); });
});

function mount() {
  if (!document.body) return setTimeout(mount, 30);
  document.body.appendChild(pad);
  document.body.appendChild(toggle);
  document.body.appendChild(speedBox);
  setOn(touch);
}
mount();

/* Joysticks and gamepads */
var padHeld = {};
function padSet(name, on) { if (on && !padHeld[name]) { padHeld[name] = 1; press(name); } else if (!on && padHeld[name]) { padHeld[name] = 0; release(name); } }
function poll() {
  var list = navigator.getGamepads ? navigator.getGamepads() : [];
  var g = null;
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].connected) { g = list[i]; break; }
  if (g) {
    var ax = g.axes[0] || 0, ay = g.axes[1] || 0, b = g.buttons, on = function(n){ return !!(b[n] && b[n].pressed); };
    padSet("left", ax < -0.5 || on(14));
    padSet("right", ax > 0.5 || on(15));
    padSet("up", ay < -0.5 || on(12));
    padSet("down", ay > 0.5 || on(13));
    padSet("a", on(0) || on(1) || on(2) || on(3));
    padSet("start", on(9));
    requestAnimationFrame(poll);
  } else {
    for (var n in padHeld) padSet(n, false);
    polling = false;
  }
}
var polling = false;
function startPoll() { if (!polling) { polling = true; requestAnimationFrame(poll); } }
window.addEventListener("gamepadconnected", startPoll);
try { var gl = navigator.getGamepads ? navigator.getGamepads() : []; for (var j = 0; j < gl.length; j++) if (gl[j]) { startPoll(); break; } } catch (e) {}
})();`;

const SPEED_KEY = "aik-pad-speed";

/** The control speed the player last chose on this device (1–10, default 5). */
export function savedPadSpeed(): number {
  try {
    const n = Number(localStorage.getItem(SPEED_KEY));
    return n >= 1 && n <= 10 ? n : 5;
  } catch {
    return 5;
  }
}

/** Remembers a speed the in-frame slider sent up (the frame's own storage is sandboxed away). */
export function listenForPadSpeed(): () => void {
  const onMessage = (e: MessageEvent) => {
    const d = e.data as { type?: string; value?: unknown } | null;
    if (!d || d.type !== "kai-pad-speed") return;
    const n = Number(d.value);
    if (n >= 1 && n <= 10) {
      try {
        localStorage.setItem(SPEED_KEY, String(Math.round(n)));
      } catch {
        /* private window */
      }
    }
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}

/** The game's HTML with the controls script added just before </body>, at the player's saved speed. */
export function withGameControls(html: string, speed = savedPadSpeed()): string {
  const tag = `<script>window.__kaiSpeed=${Math.max(1, Math.min(10, Math.round(speed)))};${SCRIPT}</script>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${tag}</body>`) : `${html}${tag}`;
}
