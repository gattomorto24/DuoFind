/*
  Collegamento al progetto Supabase. Qui vanno SOLO dati pubblici: chi apre il
  sito li vede comunque. Mai la chiave segreta (sb_secret_…) o «service_role»:
  il sito si rifiuta di partire.

  Lasciati vuoti, il sito li chiede alla prima apertura e li ricorda solo su
  quel telefono o computer. Guida: docs/REMOTE_SETUP.md
*/
window.DUOFIND_REMOTE = {
  supabaseUrl: '',      // https://abcd.supabase.co
  supabaseKey: '',      // sb_publishable_…
  vapidPublicKey: '',   // solo se configuri le notifiche push
};
