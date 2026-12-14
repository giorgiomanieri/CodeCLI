const bridge = window.cloudcliDesktop;
const retryButton = document.getElementById('retry');

document.getElementById('show-logs').addEventListener('click', () => bridge.showLogs());
retryButton.addEventListener('click', () => {
  retryButton.disabled = true;
  void bridge.retry().finally(() => {
    retryButton.disabled = false;
  });
});

void bridge.getError().then(({ message, logs }) => {
  document.getElementById('message').textContent = message || '';
  const logsElement = document.getElementById('logs');
  logsElement.textContent = logs && logs.length ? logs.join('\n') : 'Nessun log disponibile.';
  logsElement.scrollTop = logsElement.scrollHeight;
});
