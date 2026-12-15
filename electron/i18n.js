import fs from 'node:fs';

/**
 * Texts of the desktop app (tray, menus, dialogs, startup errors). The interface has its own
 * in src/modules/i18n and tells this process which language is chosen there, so both agree.
 */
export const LANGUAGES = ['en', 'fr', 'es', 'de', 'it'];

/** Each entry follows the order of LANGUAGES. */
export const TEXTS = {
  statusOk: [
    'Server: running',
    'Serveur : actif',
    'Servidor: activo',
    'Server: aktiv',
    'Server: attivo',
  ],
  statusRestarting: [
    'Server: restarting…',
    'Serveur : redémarrage…',
    'Servidor: reiniciando…',
    'Server: Neustart…',
    'Server: riavvio…',
  ],
  statusDown: [
    'Server: not responding',
    'Serveur : ne répond pas',
    'Servidor: no responde',
    'Server: antwortet nicht',
    'Server: non risponde',
  ],
  statusFailed: [
    'Server: error',
    'Serveur : erreur',
    'Servidor: error',
    'Server: Fehler',
    'Server: errore',
  ],
  statusSlow: [
    'Server: busy, waiting…',
    'Serveur : occupé, en attente…',
    'Servidor: ocupado, en espera…',
    'Server: ausgelastet, bitte warten…',
    'Server: occupato, in attesa…',
  ],
  startedByHand: [
    '{{status}} (started by hand)',
    '{{status}} (démarré manuellement)',
    '{{status}} (iniciado a mano)',
    '{{status}} (manuell gestartet)',
    '{{status}} (avviato a mano)',
  ],
  open: [
    'Open',
    'Ouvrir',
    'Abrir',
    'Öffnen',
    'Apri',
  ],
  openInBrowser: [
    'Open in the browser',
    'Ouvrir dans le navigateur',
    'Abrir en el navegador',
    'Im Browser öffnen',
    'Apri nel browser',
  ],
  copyLanAddress: [
    'Copy LAN address',
    'Copier l’adresse du réseau local',
    'Copiar la dirección de red local',
    'LAN-Adresse kopieren',
    'Copia indirizzo LAN',
  ],
  restartServer: [
    'Restart server',
    'Redémarrer le serveur',
    'Reiniciar el servidor',
    'Server neu starten',
    'Riavvia server',
  ],
  showLogs: [
    'Show logs',
    'Afficher les journaux',
    'Mostrar los registros',
    'Protokolle anzeigen',
    'Mostra log',
  ],
  openAtLogin: [
    'Start with Windows',
    'Démarrer avec Windows',
    'Iniciar con Windows',
    'Mit Windows starten',
    'Avvia con Windows',
  ],
  keepServerRunning: [
    'Keep the server running after quitting',
    'Laisser le serveur actif après avoir quitté',
    'Mantener el servidor activo al salir',
    'Server nach dem Beenden weiterlaufen lassen',
    'Lascia acceso il server all’uscita',
  ],
  quit: [
    'Quit',
    'Quitter',
    'Salir',
    'Beenden',
    'Esci',
  ],
  hideToTray: [
    'Minimize {{app}} to the tray',
    'Réduire {{app}} dans la zone de notification',
    'Minimizar {{app}} a la bandeja',
    '{{app}} in den Infobereich minimieren',
    'Riduci {{app}} a icona',
  ],
  about: [
    'About {{app}}',
    'À propos de {{app}}',
    'Acerca de {{app}}',
    'Über {{app}}',
    'Informazioni su {{app}}',
  ],
  copyDiagnostics: [
    'Copy diagnostics',
    'Copier les diagnostics',
    'Copiar el diagnóstico',
    'Diagnose kopieren',
    'Copia diagnostica',
  ],
  hide: [
    'Hide {{app}}',
    'Masquer {{app}}',
    'Ocultar {{app}}',
    '{{app}} ausblenden',
    'Nascondi {{app}}',
  ],
  edit: [
    'Edit',
    'Édition',
    'Editar',
    'Bearbeiten',
    'Modifica',
  ],
  undo: [
    'Undo',
    'Annuler',
    'Deshacer',
    'Rückgängig',
    'Annulla',
  ],
  redo: [
    'Redo',
    'Rétablir',
    'Rehacer',
    'Wiederholen',
    'Ripeti',
  ],
  cut: [
    'Cut',
    'Couper',
    'Cortar',
    'Ausschneiden',
    'Taglia',
  ],
  copy: [
    'Copy',
    'Copier',
    'Copiar',
    'Kopieren',
    'Copia',
  ],
  paste: [
    'Paste',
    'Coller',
    'Pegar',
    'Einfügen',
    'Incolla',
  ],
  selectAll: [
    'Select all',
    'Tout sélectionner',
    'Seleccionar todo',
    'Alles auswählen',
    'Seleziona tutto',
  ],
  view: [
    'View',
    'Affichage',
    'Ver',
    'Ansicht',
    'Vista',
  ],
  reload: [
    'Reload',
    'Recharger',
    'Recargar',
    'Neu laden',
    'Ricarica',
  ],
  forceReload: [
    'Force reload',
    'Forcer le rechargement',
    'Forzar la recarga',
    'Neu laden erzwingen',
    'Forza ricarica',
  ],
  devTools: [
    'Developer tools',
    'Outils de développement',
    'Herramientas de desarrollo',
    'Entwicklerwerkzeuge',
    'Strumenti sviluppatore',
  ],
  viewDevTools: [
    'Open developer tools for the view',
    'Ouvrir les outils de développement de la vue',
    'Abrir las herramientas de desarrollo de la vista',
    'Entwicklerwerkzeuge der Ansicht öffnen',
    'Apri strumenti sviluppatore della vista',
  ],
  copyWebContents: [
    'Copy WebContents diagnostics',
    'Copier les diagnostics WebContents',
    'Copiar el diagnóstico de WebContents',
    'WebContents-Diagnose kopieren',
    'Copia diagnostica WebContents',
  ],
  resetZoom: [
    'Actual size',
    'Taille réelle',
    'Tamaño real',
    'Originalgröße',
    'Dimensioni effettive',
  ],
  zoomIn: [
    'Zoom in',
    'Zoom avant',
    'Acercar',
    'Vergrößern',
    'Ingrandisci',
  ],
  zoomOut: [
    'Zoom out',
    'Zoom arrière',
    'Alejar',
    'Verkleinern',
    'Riduci',
  ],
  fullScreen: [
    'Full screen',
    'Plein écran',
    'Pantalla completa',
    'Vollbild',
    'Schermo intero',
  ],
  window: [
    'Window',
    'Fenêtre',
    'Ventana',
    'Fenster',
    'Finestra',
  ],
  minimize: [
    'Minimize',
    'Réduire',
    'Minimizar',
    'Minimieren',
    'Riduci a icona',
  ],
  zoomWindow: [
    'Zoom',
    'Zoom',
    'Zoom',
    'Zoomen',
    'Zoom',
  ],
  bringToFront: [
    'Bring all to front',
    'Tout ramener au premier plan',
    'Traer todo al frente',
    'Alle nach vorne bringen',
    'Porta tutto in primo piano',
  ],
  stillRunningTitle: [
    '{{app}} is still running',
    '{{app}} est toujours actif',
    '{{app}} sigue activo',
    '{{app}} läuft weiter',
    '{{app}} è ancora attivo',
  ],
  stillRunningText: [
    'The server stays on. To close it completely: right-click this icon, then Quit.',
    'Le serveur reste actif. Pour tout fermer : clic droit sur cette icône, puis Quitter.',
    'El servidor sigue encendido. Para cerrarlo del todo: clic derecho en este icono y luego Salir.',
    'Der Server läuft weiter. Zum vollständigen Beenden: Rechtsklick auf dieses Symbol, dann „Beenden“.',
    'Il server resta acceso. Per chiudere del tutto: tasto destro su questa icona, poi Esci.',
  ],
  logs: [
    'Logs',
    'Journaux',
    'Registros',
    'Protokolle',
    'Log',
  ],
  noLogs: [
    'No logs available.',
    'Aucun journal disponible.',
    'No hay registros disponibles.',
    'Keine Protokolle verfügbar.',
    'Nessun log disponibile.',
  ],
  noActiveView: [
    'No active view',
    'Aucune vue active',
    'Ninguna vista activa',
    'Keine aktive Ansicht',
    'Nessuna vista attiva',
  ],
  viewNotLoaded: [
    'The interface has not loaded yet.',
    'L’interface n’est pas encore chargée.',
    'La interfaz aún no se ha cargado.',
    'Die Oberfläche ist noch nicht geladen.',
    'L’interfaccia non è ancora caricata.',
  ],
  linkFailed: [
    'Could not open the link',
    'Impossible d’ouvrir le lien',
    'No se pudo abrir el enlace',
    'Der Link konnte nicht geöffnet werden',
    'Impossibile aprire il collegamento',
  ],
  starting: [
    'Starting {{app}}…',
    'Démarrage de {{app}}…',
    'Iniciando {{app}}…',
    '{{app}} wird gestartet…',
    'Avvio di {{app}}…',
  ],
  opening: [
    'Opening {{app}}…',
    'Ouverture de {{app}}…',
    'Abriendo {{app}}…',
    '{{app}} wird geöffnet…',
    'Apertura di {{app}}…',
  ],
  waitingForOutput: [
    'Waiting for the server’s messages…',
    'En attente des messages du serveur…',
    'Esperando los mensajes del servidor…',
    'Warten auf Meldungen des Servers…',
    'In attesa dei messaggi del server…',
  ],
  loadTimeout: [
    '{{target}} did not load within {{seconds}} seconds.',
    '{{target}} ne s’est pas chargé en {{seconds}} secondes.',
    '{{target}} no se cargó en {{seconds}} segundos.',
    '{{target}} wurde nicht innerhalb von {{seconds}} Sekunden geladen.',
    '{{target}} non si è caricato entro {{seconds}} secondi.',
  ],
  unsupportedUrl: [
    'This address cannot be opened in the app: {{url}}',
    'Cette adresse ne peut pas être ouverte dans l’application : {{url}}',
    'Esta dirección no se puede abrir en la aplicación: {{url}}',
    'Diese Adresse kann in der App nicht geöffnet werden: {{url}}',
    'Questo indirizzo non si può aprire nell’app: {{url}}',
  ],
  leaveTitle: [
    'Leave page?',
    'Quitter la page ?',
    '¿Salir de la página?',
    'Seite verlassen?',
    'Uscire dalla pagina?',
  ],
  leaveMessage: [
    'You have unsaved changes.',
    'Vous avez des modifications non enregistrées.',
    'Tienes cambios sin guardar.',
    'Du hast nicht gespeicherte Änderungen.',
    'Ci sono modifiche non salvate.',
  ],
  leaveDetail: [
    'Leaving or reloading the page discards them.',
    'Quitter ou recharger la page les supprime.',
    'Si sales o recargas la página, se perderán.',
    'Beim Verlassen oder Neuladen der Seite gehen sie verloren.',
    'Uscendo o ricaricando la pagina vanno perse.',
  ],
  leave: [
    'Leave',
    'Quitter',
    'Salir',
    'Verlassen',
    'Esci',
  ],
  stay: [
    'Stay',
    'Rester',
    'Quedarse',
    'Bleiben',
    'Resta',
  ],
  importQuestion: [
    'Import the login and settings from CloudCLI?',
    'Importer la connexion et les paramètres de CloudCLI ?',
    '¿Importar el inicio de sesión y los ajustes de CloudCLI?',
    'Anmeldung und Einstellungen aus CloudCLI importieren?',
    'Importare login e impostazioni da CloudCLI?',
  ],
  importDetail: [
    'CloudCLI’s data ({{from}}) is copied to {{to}}: CloudCLI keeps using its own. If you decline, this question does not come back.',
    'Les données de CloudCLI ({{from}}) sont copiées dans {{to}} : CloudCLI continue d’utiliser les siennes. Si vous refusez, la question ne sera plus posée.',
    'Los datos de CloudCLI ({{from}}) se copian en {{to}}: CloudCLI sigue usando los suyos. Si lo rechazas, la pregunta no volverá a aparecer.',
    'Die Daten von CloudCLI ({{from}}) werden nach {{to}} kopiert: CloudCLI verwendet weiterhin seine eigenen. Wenn du ablehnst, wird nicht noch einmal gefragt.',
    'I dati di CloudCLI ({{from}}) vengono copiati in {{to}}: CloudCLI continua a usare i suoi. Se rifiuti, la domanda non torna.',
  ],
  import: [
    'Import',
    'Importer',
    'Importar',
    'Importieren',
    'Importa',
  ],
  doNotImport: [
    'Do not import',
    'Ne pas importer',
    'No importar',
    'Nicht importieren',
    'Non importare',
  ],
  importFailed: [
    'The import from CloudCLI failed',
    'L’importation depuis CloudCLI a échoué',
    'La importación desde CloudCLI ha fallado',
    'Der Import aus CloudCLI ist fehlgeschlagen',
    'Importazione da CloudCLI non riuscita',
  ],
  importDone: [
    'Login and settings imported. Browser preferences (theme, fonts) must be set again because the address has changed (port 3011).',
    'Connexion et paramètres importés. Les préférences du navigateur (thème, polices) doivent être redéfinies, car l’adresse a changé (port 3011).',
    'Inicio de sesión y ajustes importados. Las preferencias del navegador (tema, fuentes) deben configurarse de nuevo porque la dirección ha cambiado (puerto 3011).',
    'Anmeldung und Einstellungen importiert. Die Browser-Einstellungen (Design, Schriften) müssen neu gesetzt werden, da sich die Adresse geändert hat (Port 3011).',
    'Importati login e impostazioni. Le preferenze del browser (tema, caratteri) vanno reimpostate perché l’indirizzo è cambiato (porta 3011).',
  ],
  importHasUsers: [
    '{{database}} already has users: it is not replaced',
    '{{database}} contient déjà des utilisateurs : elle n’est pas remplacée',
    '{{database}} ya tiene usuarios: no se reemplaza',
    '{{database}} enthält bereits Benutzer und wird nicht ersetzt',
    '{{database}} ha già degli utenti: non viene sostituito',
  ],
  importServerNotStopped: [
    'The CodeCLI server started by the app did not stop: the import is postponed to the next start.',
    'Le serveur CodeCLI lancé par l’application ne s’est pas arrêté : l’importation est reportée au prochain démarrage.',
    'El servidor de CodeCLI iniciado por la aplicación no se ha detenido: la importación se aplaza al próximo inicio.',
    'Der von der App gestartete CodeCLI-Server wurde nicht beendet: Der Import wird auf den nächsten Start verschoben.',
    'Il server di CodeCLI avviato dall’app non si è fermato: importazione rimandata al prossimo avvio.',
  ],
  importServerInUse: [
    'A CodeCLI server is running at {{url}} and uses the data: close it and restart the app to import.',
    'Un serveur CodeCLI est actif à l’adresse {{url}} et utilise les données : fermez-le et redémarrez l’application pour importer.',
    'Hay un servidor de CodeCLI activo en {{url}} que usa los datos: ciérralo y reinicia la aplicación para importar.',
    'Ein CodeCLI-Server läuft unter {{url}} und verwendet die Daten: Beende ihn und starte die App neu, um zu importieren.',
    'Un server CodeCLI è acceso a {{url}} e usa i dati: chiudilo e riavvia l’app per importare.',
  ],
  agentsBusy: [
    'Agents are still working: close anyway?',
    'Des agents travaillent encore : fermer quand même ?',
    'Hay agentes trabajando: ¿cerrar de todos modos?',
    'Es arbeiten noch Agenten: trotzdem schließen?',
    'Ci sono agenti al lavoro: chiudere comunque?',
  ],
  closeAnyway: [
    'Close anyway',
    'Fermer quand même',
    'Cerrar de todos modos',
    'Trotzdem schließen',
    'Chiudi comunque',
  ],
  cancel: [
    'Cancel',
    'Annuler',
    'Cancelar',
    'Abbrechen',
    'Annulla',
  ],
  diagnosticsCopiedTitle: [
    'Diagnostics copied',
    'Diagnostics copiés',
    'Diagnóstico copiado',
    'Diagnose kopiert',
    'Diagnostica copiata',
  ],
  diagnosticsCopied: [
    'The diagnostics of CodeCLI desktop were copied to the clipboard.',
    'Les diagnostics de CodeCLI desktop ont été copiés dans le presse-papiers.',
    'El diagnóstico de CodeCLI desktop se ha copiado en el portapapeles.',
    'Die Diagnose von CodeCLI Desktop wurde in die Zwischenablage kopiert.',
    'La diagnostica di CodeCLI desktop è stata copiata negli appunti.',
  ],
  urlUnavailable: [
    'The local address of CodeCLI is not available yet.',
    'L’adresse locale de CodeCLI n’est pas encore disponible.',
    'La dirección local de CodeCLI aún no está disponible.',
    'Die lokale Adresse von CodeCLI ist noch nicht verfügbar.',
    'L’indirizzo locale di CodeCLI non è ancora disponibile.',
  ],
  urlCopiedTitle: [
    'Address copied',
    'Adresse copiée',
    'Dirección copiada',
    'Adresse kopiert',
    'Indirizzo copiato',
  ],
  lanUrlCopied: [
    'Local network address copied.',
    'Adresse du réseau local copiée.',
    'Dirección de la red local copiada.',
    'Adresse im lokalen Netzwerk kopiert.',
    'Indirizzo di rete locale copiato.',
  ],
  localUrlCopied: [
    'Local address copied.',
    'Adresse locale copiée.',
    'Dirección local copiada.',
    'Lokale Adresse kopiert.',
    'Indirizzo locale copiato.',
  ],
  lanUrlHint: [
    'Use this address from another device on the same network.',
    'Utilisez cette adresse depuis un autre appareil du même réseau.',
    'Usa esta dirección desde otro dispositivo de la misma red.',
    'Verwende diese Adresse auf einem anderen Gerät im selben Netzwerk.',
    'Usa questo indirizzo da un altro dispositivo sulla stessa rete.',
  ],
  openFailed: [
    'Could not open CodeCLI',
    'Impossible d’ouvrir CodeCLI',
    'No se pudo abrir CodeCLI',
    'CodeCLI konnte nicht geöffnet werden',
    'Impossibile aprire CodeCLI',
  ],
  openWebFailed: [
    'Could not open the web interface',
    'Impossible d’ouvrir l’interface web',
    'No se pudo abrir la interfaz web',
    'Die Weboberfläche konnte nicht geöffnet werden',
    'Impossibile aprire l’interfaccia web',
  ],
  copyLanFailed: [
    'Could not copy the LAN address',
    'Impossible de copier l’adresse du réseau local',
    'No se pudo copiar la dirección de red local',
    'Die LAN-Adresse konnte nicht kopiert werden',
    'Impossibile copiare l’indirizzo LAN',
  ],
  restartFailed: [
    'Could not restart the server',
    'Impossible de redémarrer le serveur',
    'No se pudo reiniciar el servidor',
    'Der Server konnte nicht neu gestartet werden',
    'Impossibile riavviare il server',
  ],
  showLogsFailed: [
    'Could not show the logs',
    'Impossible d’afficher les journaux',
    'No se pudieron mostrar los registros',
    'Die Protokolle konnten nicht angezeigt werden',
    'Impossibile mostrare i log',
  ],
  openAtLoginFailed: [
    'Could not change the start with Windows',
    'Impossible de modifier le démarrage avec Windows',
    'No se pudo cambiar el inicio con Windows',
    'Der Start mit Windows konnte nicht geändert werden',
    'Impossibile cambiare l’avvio con Windows',
  ],
  settingFailed: [
    'Could not change the setting',
    'Impossible de modifier le paramètre',
    'No se pudo cambiar el ajuste',
    'Die Einstellung konnte nicht geändert werden',
    'Impossibile cambiare l’impostazione',
  ],
  quitFailed: [
    'Could not quit',
    'Impossible de quitter',
    'No se pudo salir',
    'Beenden nicht möglich',
    'Impossibile uscire',
  ],
  startFailed: [
    'CodeCLI could not start',
    'CodeCLI n’a pas pu démarrer',
    'CodeCLI no se pudo iniciar',
    'CodeCLI konnte nicht gestartet werden',
    'Avvio di CodeCLI non riuscito',
  ],
  basedOn: [
    'CodeCLI, based on CloudCLI (siteboon/claudecodeui)',
    'CodeCLI, basé sur CloudCLI (siteboon/claudecodeui)',
    'CodeCLI, basado en CloudCLI (siteboon/claudecodeui)',
    'CodeCLI, basierend auf CloudCLI (siteboon/claudecodeui)',
    'CodeCLI, basato su CloudCLI (siteboon/claudecodeui)',
  ],
  serverNotBuilt: [
    'The CodeCLI server has not been built ({{entry}} is missing). Run npm ci && npm run build in the project folder, then restart the app.',
    'Le serveur CodeCLI n’a pas été compilé ({{entry}} est introuvable). Exécutez npm ci && npm run build dans le dossier du projet, puis redémarrez l’application.',
    'El servidor de CodeCLI no se ha compilado (falta {{entry}}). Ejecuta npm ci && npm run build en la carpeta del proyecto y reinicia la aplicación.',
    'Der CodeCLI-Server wurde nicht gebaut ({{entry}} fehlt). Führe npm ci && npm run build im Projektordner aus und starte dann die App neu.',
    'Il server di CodeCLI non è stato compilato (manca {{entry}}). Esegui npm ci && npm run build nella cartella del progetto, poi riavvia l’app.',
  ],
  serverNotStopped: [
    'The CodeCLI server is still running and could not be stopped.',
    'Le serveur CodeCLI est toujours actif et n’a pas pu être arrêté.',
    'El servidor de CodeCLI sigue activo y no se pudo detener.',
    'Der CodeCLI-Server läuft noch und konnte nicht beendet werden.',
    'Il server di CodeCLI è ancora acceso e non è stato possibile fermarlo.',
  ],
  serverNotReady: [
    'The CodeCLI server did not become ready at {{url}}.',
    'Le serveur CodeCLI n’est pas devenu disponible à l’adresse {{url}}.',
    'El servidor de CodeCLI no llegó a estar listo en {{url}}.',
    'Der CodeCLI-Server wurde unter {{url}} nicht bereit.',
    'Il server di CodeCLI non è diventato disponibile a {{url}}.',
  ],
  serverUnrecoverable: [
    'The server does not respond and could not be restarted.',
    'Le serveur ne répond pas et n’a pas pu être redémarré.',
    'El servidor no responde y no se pudo reiniciar.',
    'Der Server antwortet nicht und konnte nicht neu gestartet werden.',
    'Il server non risponde e non è stato possibile riavviarlo.',
  ],
  serverDidNotStart: [
    'The server did not start',
    'Le serveur n’a pas démarré',
    'El servidor no se ha iniciado',
    'Der Server ist nicht gestartet',
    'Il server non è partito',
  ],
  retry: [
    'Try again',
    'Réessayer',
    'Reintentar',
    'Erneut versuchen',
    'Riprova',
  ],
  notificationsUnsupported: [
    'Native notifications are not supported on this system.',
    'Les notifications natives ne sont pas prises en charge sur ce système.',
    'Este sistema no admite notificaciones nativas.',
    'Native Benachrichtigungen werden auf diesem System nicht unterstützt.',
    'Le notifiche native non sono supportate su questo sistema.',
  ],
};

let language = 'en';

/** The first candidate the app is translated into ('it-IT' counts as 'it'); English when none is. */
export function pickLanguage(candidates) {
  return candidates
    .map((candidate) => String(candidate || '').toLowerCase().split('-')[0])
    .find((candidate) => LANGUAGES.includes(candidate)) || 'en';
}

export function getLanguage() {
  return language;
}

/** Reads the language last chosen in the interface; before the first choice, the system's. */
export function loadLanguage(filePath, systemLanguages) {
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(filePath, 'utf8')).language;
  } catch {
    // Not chosen yet, or unreadable.
  }
  language = pickLanguage([saved, ...systemLanguages]);
}

/** Stores the interface's language. Returns whether it changed. */
export function saveLanguage(filePath, chosen) {
  const next = pickLanguage([chosen]);
  if (next === language && fs.existsSync(filePath)) return false;
  language = next;
  fs.writeFileSync(filePath, JSON.stringify({ language }), 'utf8');
  return true;
}

export function t(key, params = {}) {
  const text = TEXTS[key][LANGUAGES.indexOf(language)];
  return text.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(params[name] ?? ''));
}
