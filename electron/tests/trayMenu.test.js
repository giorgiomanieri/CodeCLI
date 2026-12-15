import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadLanguage } from '../i18n.js';
import { buildAppHideMenuItem, buildTrayMenuTemplate } from '../trayMenu.js';

loadLanguage('', ['it']);

const baseState = {
  lanUrl: 'http://192.168.1.10:3011',
  owned: true,
  serverStatus: 'ok',
  openAtLogin: false,
  keepServerRunning: false,
};

const actionNames = [
  'open', 'openInBrowser', 'copyLanUrl', 'restartServer', 'showLogs',
  'toggleOpenAtLogin', 'toggleKeepServerRunning', 'checkUpdates', 'quit',
];

function makeActions() {
  const calls = [];
  const actions = {};
  for (const name of actionNames) actions[name] = (...args) => calls.push([name, ...args]);
  return { actions, calls };
}

const find = (template, label) => template.find((item) => item.label === label);

describe('buildTrayMenuTemplate', () => {
  it('labelsInOrder', () => {
    const template = buildTrayMenuTemplate(baseState, makeActions().actions);
    const sequence = template.map((item) => (item.type === 'separator' ? '---' : item.label));
    assert.deepEqual(sequence, [
      'Server: attivo',
      '---',
      'Apri',
      'Apri nel browser',
      'Copia indirizzo LAN',
      '---',
      'Riavvia server',
      'Mostra log',
      '---',
      'Avvia con Windows',
      "Lascia acceso il server all’uscita",
      '---',
      'Esci',
    ]);
    assert.equal(template[0].enabled, false);
  });

  it('updateItemFollowsTheUpdater', () => {
    const { actions, calls } = makeActions();
    const itemFor = (update) => buildTrayMenuTemplate({ ...baseState, update }, actions).at(-2);
    assert.equal(itemFor({ version: null, isBusy: false }).label, 'Cerca aggiornamenti…');
    const item = itemFor({ version: '2.0.0', isBusy: false });
    assert.equal(item.label, 'Aggiorna alla 2.0.0…');
    item.click();
    assert.deepEqual(calls, [['checkUpdates']]);
    assert.equal(itemFor({ version: '2.0.0', isBusy: true }).enabled, false);
  });

  it('statusLineFollowsServerStatus', () => {
    const labels = {
      ok: 'Server: attivo',
      restarting: 'Server: riavvio…',
      down: 'Server: non risponde',
      failed: 'Server: errore',
      slow: 'Server: occupato, in attesa…',
    };
    for (const [status, label] of Object.entries(labels)) {
      const template = buildTrayMenuTemplate({ ...baseState, serverStatus: status }, makeActions().actions);
      assert.equal(template[0].label, label);
    }
  });

  it('restartDisabledWhenNotOwned', () => {
    const template = buildTrayMenuTemplate({ ...baseState, owned: false }, makeActions().actions);
    assert.equal(find(template, 'Riavvia server').enabled, false);
    assert.equal(template[0].label, 'Server: attivo (avviato a mano)');
    assert.equal(find(buildTrayMenuTemplate(baseState, makeActions().actions), 'Riavvia server').enabled, true);
  });

  it('restartDisabledWhileStartingOrRestarting', () => {
    const template = buildTrayMenuTemplate({ ...baseState, serverStatus: 'restarting' }, makeActions().actions);
    assert.equal(find(template, 'Riavvia server').enabled, false);
  });

  it('copyLanDisabledWithoutLanUrl', () => {
    const template = buildTrayMenuTemplate({ ...baseState, lanUrl: null }, makeActions().actions);
    assert.equal(find(template, 'Copia indirizzo LAN').enabled, false);
    assert.equal(find(buildTrayMenuTemplate(baseState, makeActions().actions), 'Copia indirizzo LAN').enabled, true);
  });

  it('checkboxesReflectState', () => {
    const off = buildTrayMenuTemplate(baseState, makeActions().actions);
    const on = buildTrayMenuTemplate({ ...baseState, openAtLogin: true, keepServerRunning: true }, makeActions().actions);
    for (const label of ['Avvia con Windows', "Lascia acceso il server all’uscita"]) {
      assert.equal(find(off, label).type, 'checkbox');
      assert.equal(find(off, label).checked, false);
      assert.equal(find(on, label).checked, true);
    }
  });

  it('clicksCallActions', () => {
    const { actions, calls } = makeActions();
    const template = buildTrayMenuTemplate({ ...baseState, update: { version: null, isBusy: false } }, actions);
    for (const label of ['Apri', 'Apri nel browser', 'Copia indirizzo LAN', 'Riavvia server', 'Mostra log', 'Avvia con Windows', "Lascia acceso il server all’uscita", 'Cerca aggiornamenti…', 'Esci']) {
      find(template, label).click();
    }
    assert.deepEqual(calls.map((call) => call[0]), actionNames);
  });
});

describe('buildAppHideMenuItem', () => {
  it('ctrlQHidesTheAppInsteadOfQuitting', () => {
    const calls = [];
    const item = buildAppHideMenuItem('CodeCLI', () => calls.push('hide'));
    assert.equal(item.label, 'Riduci CodeCLI a icona');
    assert.equal(item.role, undefined, "role 'quit' would end the app and its server");
    assert.equal(item.accelerator, 'CmdOrCtrl+Q');
    item.click();
    assert.deepEqual(calls, ['hide']);
  });

  it('slowServerStillAllowsARestart', () => {
    const template = buildTrayMenuTemplate({ ...baseState, serverStatus: 'slow' }, makeActions().actions);
    assert.equal(find(template, 'Riavvia server').enabled, true);
  });
});
