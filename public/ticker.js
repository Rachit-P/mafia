// Browsers slow down timers in background tabs, and the narrator is usually looking at a video call.
// Timers in a worker keep their pace.
setInterval(() => postMessage(0), 500);
