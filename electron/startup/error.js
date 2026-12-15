const bridge = window.cloudcliDesktop;
const retryButton = document.getElementById('retry');

document.getElementById('show-logs').addEventListener('click', () => bridge.showLogs());
retryButton.addEventListener('click', () => {
  retryButton.disabled = true;
  void bridge.retry().finally(() => {
    retryButton.disabled = false;
  });
});

void bridge.getError().then(({ message, logs, language, texts }) => {
  document.documentElement.lang = language;
  document.getElementById('title').textContent = texts.title;
  document.getElementById('show-logs').textContent = texts.showLogs;
  retryButton.textContent = texts.retry;
  document.getElementById('message').textContent = message || '';
  const logsElement = document.getElementById('logs');
  logsElement.textContent = logs && logs.length ? logs.join('\n') : texts.noLogs;
  logsElement.scrollTop = logsElement.scrollHeight;
});
