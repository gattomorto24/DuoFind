// Solo timer: in una scheda nascosta il browser rallenta i timer della pagina
// fino a uno al minuto, quelli di un worker no.
const timers = new Map();
onmessage = ({ data: { id, ms } }) => {
  if (ms === undefined) { clearTimeout(timers.get(id)); timers.delete(id); return; }
  timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
};
