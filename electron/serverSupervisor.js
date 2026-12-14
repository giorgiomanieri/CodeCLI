/**
 * Supervisore del server locale: controlla periodicamente la salute e, se il
 * server (avviato dall'app) cade, lo riavvia. Funzioni iniettate, nessuna
 * dipendenza da localServer.
 *
 * Stati emessi tramite onState:
 *  - ok:         il server risponde (emesso solo dopo un cambio di stato)
 *  - restarting: riavvio in corso
 *  - slow:       /health non risponde ma il processo è vivo: si aspetta, non si riavvia
 *  - down:       server non proprio che non risponde (non si riavvia)
 *  - failed:     superati maxRestarts riavvii in restartWindowMs (anche riusciti: un server
 *                che riparte e ricade è in un ciclo di crash); serve resetFailures()
 */
export class ServerSupervisor {
  constructor({
    checkHealth,
    restart,
    canRestart,
    // Un server vivo ma occupato non è morto: riavviarlo chiuderebbe tutti i terminali.
    isProcessAlive = async () => false,
    canConnect = async () => false,
    slowRestartAfterMs = 60 * 1000,
    intervalMs = 5000,
    failuresBeforeRestart = 3,
    maxRestarts = 3,
    restartWindowMs = 10 * 60 * 1000,
    onState = () => {},
    timers = { setInterval, clearInterval },
    now = Date.now,
  }) {
    this.checkHealth = checkHealth;
    this.restart = restart;
    this.canRestart = canRestart;
    this.isProcessAlive = isProcessAlive;
    this.canConnect = canConnect;
    this.slowRestartAfterMs = slowRestartAfterMs;
    // Istante del primo /health fallito della serie in corso.
    this.failingSince = null;
    this.intervalMs = intervalMs;
    this.failuresBeforeRestart = failuresBeforeRestart;
    this.maxRestarts = maxRestarts;
    this.restartWindowMs = restartWindowMs;
    this.onState = onState;
    this.timers = timers;
    this.now = now;
    // Istanti dei riavvii recenti, per riconoscere un ciclo di crash.
    this.restartTimes = [];

    this.handle = null;
    this.busy = false;
    this.failures = 0;
    this.attempts = 0;
    this.gaveUp = false;
    this.status = 'ok';
  }

  start() {
    if (this.handle !== null) return;
    this.handle = this.timers.setInterval(() => this.tick(), this.intervalMs);
  }

  stop() {
    if (this.handle === null) return;
    this.timers.clearInterval(this.handle);
    this.handle = null;
  }

  resetFailures() {
    this.failures = 0;
    this.failingSince = null;
    this.attempts = 0;
    this.restartTimes = [];
    this.gaveUp = false;
  }

  emit(status, extra = {}) {
    this.status = status;
    this.onState({ status, attempts: this.attempts, ...extra });
  }

  async tick() {
    if (this.busy || this.gaveUp) return;
    this.busy = true;
    try {
      await this.check();
    } catch (error) {
      // Gira in un setInterval del processo principale: un errore qui non deve diventare un
      // unhandled rejection né fermare i controlli successivi.
      console.error('[ServerSupervisor] controllo non riuscito:', error?.message || error);
    } finally {
      this.busy = false;
    }
  }

  async check() {
    let healthy = false;
    try {
      healthy = Boolean(await this.checkHealth());
    } catch {
      healthy = false;
    }

    if (healthy) {
      this.failures = 0;
      this.failingSince = null;
      if (this.status !== 'ok') this.emit('ok');
      return;
    }

    if (this.failingSince === null) this.failingSince = this.now();
    this.failures += 1;
    if (this.failures < this.failuresBeforeRestart) return;

    if (!this.canRestart()) {
      if (this.status !== 'down') this.emit('down');
      return;
    }

    // Processo vivo: si riavvia solo dopo un minuto intero di /health falliti e se la porta non
    // accetta nemmeno una connessione TCP. Altrimenti è solo lento.
    if (await this.isProcessAlive()) {
      const failingForMs = this.now() - this.failingSince;
      if (failingForMs < this.slowRestartAfterMs || await this.canConnect()) {
        if (this.status !== 'slow') this.emit('slow');
        return;
      }
    }

    const now = this.now();
    this.restartTimes = this.restartTimes.filter((time) => now - time < this.restartWindowMs);
    if (this.restartTimes.length >= this.maxRestarts) {
      // Riparte e ricade: ciclo di crash, si mostra l'errore invece di riprovare all'infinito.
      this.gaveUp = true;
      this.emit('failed');
      return;
    }
    this.restartTimes.push(now);
    this.attempts = this.restartTimes.length;
    this.emit('restarting');
    try {
      const url = await this.restart();
      this.failures = 0;
      this.failingSince = null;
      this.emit('ok', { url });
    } catch {
      if (this.attempts >= this.maxRestarts) {
        this.gaveUp = true;
        this.emit('failed');
      }
    }
  }
}
