import { useEffect, useMemo, useState } from 'react';
import {
  Activity, Cable, Database, Download, Eye, History, KeyRound, LogOut, Trash2,
  Network, Plus, RefreshCw, Router, Save, Shield, UserCog, Wrench
} from 'lucide-react';
import { api, clearSession, currentUser, downloadApiFile, setSession } from './api.js';

const emptyDevice = {
  name: '',
  ipAddress: '',
  deviceType: 'switch',
  vendor: '',
  model: '',
  connectionSource: 'local_agent',
  protocol: 'ssh',
  port: 22,
  serialPath: '',
  baudRate: 9600,
  snmpEnabled: false,
  snmpCommunity: 'public',
  snmpPort: 161,
  snmpVersion: '2c',
  username: '',
  password: '',
  enablePassword: '',
  backupCommand: 'show running-config',
  restoreModeCommand: 'configure terminal',
  saveCommand: 'write memory',
  notes: ''
};

const emptyTemplate = {
  name: '',
  vendor: '',
  deviceType: 'switch',
  pagingCommands: '',
  backupCommands: '',
  notes: ''
};

function isValidIpv4(value) {
  const text = String(value || '').trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return false;
  return text.split('.').every((part) => {
    const num = Number(part);
    return Number.isInteger(num) && num >= 0 && num <= 255;
  });
}

function normalizeConnectionSource(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'local_agent' || text === 'local-agent' || text === 'local agent') return 'local_agent';
  return 'local_agent';
}

export default function App() {
  const [user, setUser] = useState(currentUser());
  const [view, setView] = useState('dashboard');
  const [devices, setDevices] = useState([]);
  const [backups, setBackups] = useState([]);
  const [audit, setAudit] = useState([]);
  const [users, setUsers] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [deviceStatuses, setDeviceStatuses] = useState({});
  const [selectedDevice, setSelectedDevice] = useState(null);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [deviceForm, setDeviceForm] = useState(emptyDevice);
  const [templateForm, setTemplateForm] = useState(emptyTemplate);
  const [manualConfig, setManualConfig] = useState('');
  const [notice, setNotice] = useState('');
  const isSerialProtocol = deviceForm.protocol === 'serial';

  const metrics = useMemo(() => ({
    devices: devices.length,
    backups: backups.length,
    failures: audit.filter((item) => item.status === 'failed').length
  }), [devices, backups, audit]);

  useEffect(() => {
    if (!user) return;
    loadAll();
    loadStatuses();
    const timer = setInterval(loadStatuses, 15000);
    return () => clearInterval(timer);
  }, [user]);

  useEffect(() => {
    function handleSessionExpired(event) {
      clearSession();
      setUser(null);
      setNotice(event?.detail?.message || 'Session expired. Please log in again.');
    }

    window.addEventListener('netconfig:session-expired', handleSessionExpired);
    return () => window.removeEventListener('netconfig:session-expired', handleSessionExpired);
  }, []);

  useEffect(() => {
    if (!user) return;
    loadAll();
  }, [view, user]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    setNotice('');
  }, [view]);

  async function loadAll() {
    const results = await Promise.allSettled([
      api('/devices'),
      api('/backups'),
      api('/audit'),
      api('/templates'),
      user?.role === 'admin' ? api('/auth/users') : Promise.resolve(null)
    ]);

    const [deviceRows, backupRows, auditRows, templateRows, userRows] = results;

    if (deviceRows.status === 'fulfilled') setDevices(deviceRows.value);
    if (backupRows.status === 'fulfilled') setBackups(backupRows.value);
    if (auditRows.status === 'fulfilled') setAudit(auditRows.value);
    if (templateRows.status === 'fulfilled') setTemplates(templateRows.value);
    if (userRows.status === 'fulfilled' && Array.isArray(userRows.value)) setUsers(userRows.value);

    const firstFailure = results.find((result) => result.status === 'rejected');
    if (firstFailure) {
      setNotice(firstFailure.reason?.message || 'Some data could not be loaded');
    }
  }

  async function loadStatuses() {
    try {
      const rows = await api('/devices/statuses');
      setDeviceStatuses(Object.fromEntries(rows.map((row) => [row.id, row])));
    } catch {
      setDeviceStatuses({});
    }
  }

  async function saveDevice(event) {
    event.preventDefault();
    if (!String(deviceForm.name || '').trim()) {
      setNotice('Device name is required');
      return;
    }
    if (deviceForm.protocol !== 'serial' && !String(deviceForm.ipAddress || '').trim()) {
      setNotice('IP address is required for SSH or Telnet devices');
      return;
    }
    if (deviceForm.protocol !== 'serial' && !isValidIpv4(deviceForm.ipAddress)) {
      setNotice('Enter a valid IPv4 address');
      return;
    }
    if (deviceForm.protocol === 'serial' && !String(deviceForm.serialPath || '').trim()) {
      setNotice('Serial path is required for serial devices');
      return;
    }
    if (deviceForm.snmpEnabled && !String(deviceForm.ipAddress || '').trim()) {
      setNotice('SNMP requires an IP address');
      return;
    }
    const path = selectedDevice ? `/devices/${selectedDevice.id}` : '/devices';
    const method = selectedDevice ? 'PUT' : 'POST';
    try {
      await api(path, { method, body: JSON.stringify(deviceForm) });
      setNotice(selectedDevice ? 'Device updated' : 'Device added');
      setSelectedDevice(null);
      setDeviceForm(emptyDevice);
      await loadAll();
      await loadStatuses();
    } catch (error) {
      setNotice(error.message || 'Device save failed');
    }
  }

  async function saveTemplate(event) {
    event.preventDefault();
    const path = selectedTemplate ? `/templates/${selectedTemplate.id}` : '/templates';
    const method = selectedTemplate ? 'PUT' : 'POST';
    await api(path, { method, body: JSON.stringify(templateForm) });
    setNotice(selectedTemplate ? 'Template updated' : 'Template added');
    setSelectedTemplate(null);
    setTemplateForm(emptyTemplate);
    await loadAll();
  }

  async function deleteTemplate(template) {
    if (!template) return;
    const ok = window.confirm(`Delete template ${template.name}?`);
    if (!ok) return;
    await api(`/templates/${template.id}`, { method: 'DELETE' });
    setNotice(`${template.name} deleted`);
    setSelectedTemplate(null);
    setTemplateForm(emptyTemplate);
    await loadAll();
  }

  async function deleteDevice(device) {
    if (!device) return;
    const ok = window.confirm(`Delete ${device.name}?`);
    if (!ok) return;
    await api(`/devices/${device.id}`, { method: 'DELETE' });
    setNotice(`${device.name} deleted, backups kept`);
    setSelectedDevice(null);
    setDeviceForm(emptyDevice);
    await loadAll();
    await loadStatuses();
  }

  async function pullBackup(device) {
    try {
      setNotice(`Pulling config from ${device.name}`);
      const backup = await api(`/backups/device/${device.id}/pull`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      setNotice(`Backup saved #${backup.id}`);
      await loadAll();
    } catch (err) {
      setNotice(`Pull failed: ${err.message}`);
    }
  }

  async function saveManualBackup() {
    if (!selectedDevice) return;
    const backup = await api(`/backups/device/${selectedDevice.id}/manual`, {
      method: 'POST',
      body: JSON.stringify({ content: manualConfig })
    });
    setManualConfig('');
    setNotice(`Manual backup saved #${backup.id}`);
    await loadAll();
  }

  async function downloadBackup(backup) {
    try {
      const filename = await downloadApiFile(`/backups/${backup.id}/download`, `backup-${backup.id}.txt`);
      setNotice(`Backup downloaded: ${filename}`);
    } catch (error) {
      setNotice(error.message || 'Backup download failed');
    }
  }

  async function autoSerial() {
    const port = await api('/devices/serial/ports/auto');
    setDeviceForm((form) => ({
      ...form,
      protocol: 'serial',
      ipAddress: '',
      port: '',
      serialPath: port?.path || ''
    }));
    setNotice(port?.path ? `Serial port selected: ${port.path}` : 'No serial port detected');
  }

  if (!user) return <AuthScreen onLogin={setUser} />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><Network size={26} /><span>NetConfig</span></div>
        <NavButton icon={Activity} label="Dashboard" active={view === 'dashboard'} onClick={() => setView('dashboard')} />
        <NavButton icon={Router} label="Devices" active={view === 'devices'} onClick={() => setView('devices')} />
        <NavButton icon={Database} label="Backups" active={view === 'backups'} onClick={() => setView('backups')} />
        {user.role === 'admin' && <NavButton icon={Wrench} label="Templates" active={view === 'templates'} onClick={() => setView('templates')} />}
        <NavButton icon={History} label="Audit" active={view === 'audit'} onClick={() => setView('audit')} />
        {user.role === 'admin' && <NavButton icon={UserCog} label="Users" active={view === 'users'} onClick={() => setView('users')} />}
        <NavButton icon={KeyRound} label="Profile" active={view === 'profile'} onClick={() => setView('profile')} />
        <button className="nav logout" onClick={() => { clearSession(); setUser(null); }}><LogOut size={18} /> Logout</button>
      </aside>

      <main className="content">
        <header className="topbar">
          <div>
            <p className="eyebrow">Network configuration backup</p>
            <h1>{titleFor(view)}</h1>
          </div>
          <button className="iconButton" title="Refresh" onClick={loadAll}><RefreshCw size={18} /></button>
        </header>
        {notice && <div className="notice">{notice}</div>}

        {view === 'dashboard' && <Dashboard metrics={metrics} devices={devices} deviceStatuses={deviceStatuses} backups={backups} audit={audit} onPull={pullBackup} />}
        {view === 'devices' && (
          <DevicesView
            devices={devices}
            deviceStatuses={deviceStatuses}
            templates={templates}
            deviceForm={deviceForm}
            setDeviceForm={setDeviceForm}
            selectedDevice={selectedDevice}
            onSelect={(device) => {
              setSelectedDevice(device);
              setDeviceForm({
                ...emptyDevice,
                ...device,
                ipAddress: device.ip_address,
                deviceType: device.device_type,
                vendor: device.vendor || '',
                model: device.model || '',
                connectionSource: normalizeConnectionSource(device.connection_source),
                serialPath: device.serial_path,
                baudRate: device.baud_rate,
                snmpEnabled: Boolean(device.snmp_enabled),
                snmpCommunity: device.snmp_community || 'public',
                snmpPort: device.snmp_port || 161,
                snmpVersion: device.snmp_version || '2c',
                password: '',
                enablePassword: ''
              });
            }}
            onNew={() => { setSelectedDevice(null); setDeviceForm(emptyDevice); }}
            onSubmit={saveDevice}
            onDelete={deleteDevice}
            onAutoSerial={autoSerial}
          />
        )}
        {view === 'backups' && (
          <BackupsView
            devices={devices}
            backups={backups}
            selectedDevice={selectedDevice}
            setSelectedDevice={setSelectedDevice}
            manualConfig={manualConfig}
            setManualConfig={setManualConfig}
            onPull={pullBackup}
            onManual={saveManualBackup}
            onDownload={downloadBackup}
            onChanged={loadAll}
          />
        )}
        {view === 'templates' && user.role === 'admin' && (
          <TemplatesView
            templates={templates}
            templateForm={templateForm}
            setTemplateForm={setTemplateForm}
            selectedTemplate={selectedTemplate}
            onSelect={(template) => {
              setSelectedTemplate(template);
              setTemplateForm({
                name: template.name || '',
                vendor: template.vendor || '',
                deviceType: template.device_type || 'any',
                pagingCommands: template.paging_commands || '',
                backupCommands: template.backup_commands || '',
                notes: template.notes || ''
              });
            }}
            onNew={() => { setSelectedTemplate(null); setTemplateForm(emptyTemplate); }}
            onSubmit={saveTemplate}
            onDelete={deleteTemplate}
          />
        )}
        {view === 'audit' && <AuditView audit={audit} />}
        {view === 'users' && <UsersView users={users} reload={loadAll} currentUser={user} setNotice={setNotice} />}
        {view === 'profile' && <ProfileView user={user} setUser={setUser} setNotice={setNotice} />}
      </main>
    </div>
  );
}

function AuthScreen({ onLogin }) {
  const [mode, setMode] = useState('login');
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '', phone: '', notes: '' });
  const [error, setError] = useState('');

  useEffect(() => {
    api('/auth/bootstrap-status')
      .then((status) => {
        setNeedsBootstrap(Boolean(status.needsBootstrap));
        if (status.needsBootstrap) setMode('bootstrap');
      })
      .catch(() => setNeedsBootstrap(false));
  }, []);

  async function submit(event) {
    event.preventDefault();
    setError('');
    try {
      if (mode === 'bootstrap') {
        await api('/auth/bootstrap-admin', { method: 'POST', body: JSON.stringify(form) });
        setNeedsBootstrap(false);
        setMode('login');
        return;
      }
      const session = await api('/auth/login', { method: 'POST', body: JSON.stringify(form) });
      setSession(session);
      onLogin(session.user);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="authPage">
      <form className="authPanel" onSubmit={submit}>
        <div className="brand big"><Shield size={30} /><span>NetConfig Backup</span></div>
        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Login</button>
          {needsBootstrap && <button type="button" className={mode === 'bootstrap' ? 'active' : ''} onClick={() => setMode('bootstrap')}>First admin</button>}
        </div>
        {mode === 'bootstrap' && <Input label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />}
        <Input label="Email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
        <Input label="Password" type="password" value={form.password} onChange={(password) => setForm({ ...form, password })} />
        {mode === 'bootstrap' && <Input label="Phone" value={form.phone} onChange={(phone) => setForm({ ...form, phone })} />}
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit">{mode === 'login' ? 'Login' : 'Create admin'}</button>
      </form>
    </div>
  );
}

function Dashboard({ metrics, devices, deviceStatuses, backups, audit, onPull }) {
  return (
    <>
      <section className="metrics">
        <Metric icon={Router} label="Devices" value={metrics.devices} />
        <Metric icon={Database} label="Backups" value={metrics.backups} />
        <Metric icon={Activity} label="Failures" value={metrics.failures} />
      </section>
      <section className="grid two">
        <Panel title="Devices">
          <div className="table">
            {devices.slice(0, 8).map((device) => (
              <div className="row" key={device.id}>
                <span className="deviceNameLine"><StatusDot status={deviceStatuses[device.id]} />{device.name} <StatusLabel status={deviceStatuses[device.id]} /></span><small>{device.protocol} {device.ip_address || device.serial_path}</small>
                <button className="iconButton" title="Backup now" onClick={() => onPull(device)}><Save size={16} /></button>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Latest Activity">
          <div className="table">
            {audit.slice(0, 8).map((item) => (
              <div className="row" key={item.id}>
                <span>{item.action}</span><small>{item.device_name || 'System'} · {item.status}</small>
              </div>
            ))}
          </div>
        </Panel>
      </section>
    </>
  );
}

function DevicesView({ devices, deviceStatuses, templates, deviceForm, setDeviceForm, selectedDevice, onSelect, onNew, onSubmit, onDelete, onAutoSerial }) {
  const matchedTemplate = findTemplateForDevice(templates, deviceForm.vendor, deviceForm.deviceType);
  const isSerialProtocol = deviceForm.protocol === 'serial';
  return (
    <section className="grid two wideLeft">
      <Panel title="Inventory" action={<button className="secondary" onClick={onNew}><Plus size={16} /> New</button>}>
        <div className="deviceList">
          {devices.map((device) => (
            <button className="deviceItem" key={device.id} onClick={() => onSelect(device)}>
              <StatusDot status={deviceStatuses[device.id]} />
              <Router size={20} />
                <span>{device.name} <StatusLabel status={deviceStatuses[device.id]} /><small>{device.vendor || device.device_type} / {device.ip_address || device.serial_path || 'No address'} / {device.protocol} / on-premises</small></span>
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={selectedDevice ? 'Edit Device' : 'Add Device'}>
        <form className="form" onSubmit={onSubmit}>
          <Input label="Device name" value={deviceForm.name} onChange={(name) => setDeviceForm({ ...deviceForm, name })} />
          {!isSerialProtocol && <Input label="IP address" value={deviceForm.ipAddress} onChange={(ipAddress) => setDeviceForm({ ...deviceForm, ipAddress })} />}
          <div className="split">
            <Input label="Vendor" value={deviceForm.vendor} onChange={(vendor) => setDeviceForm({ ...deviceForm, vendor })} />
            <Select label="Device type" value={deviceForm.deviceType} onChange={(deviceType) => setDeviceForm({ ...deviceForm, deviceType })} options={['switch', 'router', 'firewall', 'other']} />
          </div>
          {matchedTemplate && <div className="inlineInfo">Template: {matchedTemplate.name}</div>}
          <div className={isSerialProtocol ? '' : 'split'}>
            <Select
              label="Protocol"
              value={deviceForm.protocol}
              onChange={(protocol) => setDeviceForm({
                ...deviceForm,
                protocol,
                ipAddress: protocol === 'serial' && !deviceForm.snmpEnabled ? '' : deviceForm.ipAddress,
                port: protocol === 'ssh' ? 22 : protocol === 'telnet' ? 23 : '',
                serialPath: protocol === 'serial' ? deviceForm.serialPath : ''
              })}
              options={['ssh', 'telnet', 'serial']}
            />
            {!isSerialProtocol && <Input label="Port" value={deviceForm.port || ''} onChange={(port) => setDeviceForm({ ...deviceForm, port })} />}
          </div>
          {deviceForm.protocol === 'serial' && (
            <div className="split auto">
              <Input label="Serial path" value={deviceForm.serialPath} onChange={(serialPath) => setDeviceForm({ ...deviceForm, serialPath })} />
              <button className="secondary" type="button" onClick={onAutoSerial}><Cable size={16} /> Auto</button>
            </div>
          )}
          <div className="split">
            <Input label="Username" value={deviceForm.username} onChange={(username) => setDeviceForm({ ...deviceForm, username })} />
            <Input label="Password" type="password" value={deviceForm.password} onChange={(password) => setDeviceForm({ ...deviceForm, password })} />
          </div>
          <Input label="Enable password" type="password" value={deviceForm.enablePassword} onChange={(enablePassword) => setDeviceForm({ ...deviceForm, enablePassword })} />
          <label className="field">
            <span>SNMP monitoring</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={Boolean(deviceForm.snmpEnabled)}
                onChange={(event) => setDeviceForm({ ...deviceForm, snmpEnabled: event.target.checked })}
              />
              <span>Enable SNMP status and port monitoring</span>
            </label>
          </label>
          {deviceForm.snmpEnabled && (
            <>
              <div className="split">
                <Input label="SNMP community" value={deviceForm.snmpCommunity} onChange={(snmpCommunity) => setDeviceForm({ ...deviceForm, snmpCommunity })} />
                <Input label="SNMP port" value={deviceForm.snmpPort} onChange={(snmpPort) => setDeviceForm({ ...deviceForm, snmpPort })} />
              </div>
              <Select
                label="SNMP version"
                value={deviceForm.snmpVersion}
                onChange={(snmpVersion) => setDeviceForm({ ...deviceForm, snmpVersion })}
                options={[
                  { label: 'SNMP v2c', value: '2c' },
                  { label: 'SNMP v1', value: '1' }
                ]}
              />
            </>
          )}
          <div className="buttonRow">
            <button className="primary" type="submit"><Save size={16} /> Save device</button>
            {selectedDevice && <button className="secondary dangerOutline" type="button" onClick={() => onDelete(selectedDevice)}><Trash2 size={16} /> Delete</button>}
          </div>
        </form>
        {selectedDevice && Boolean(selectedDevice.snmp_enabled) && (
          <SnmpOverviewPanel device={selectedDevice} />
        )}
      </Panel>
    </section>
  );
}

function SnmpOverviewPanel({ device }) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadOverview() {
      setLoading(true);
      setError('');
      try {
        const next = await api(`/devices/${device.id}/snmp-overview`);
        if (!cancelled) setOverview(next);
      } catch (loadError) {
        if (!cancelled) {
          setOverview(null);
          setError(loadError.message || 'SNMP overview could not be loaded');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadOverview();
    return () => {
      cancelled = true;
    };
  }, [device.id, refreshNonce]);

  const summary = overview?.portSummary || { total: 0, up: 0, down: 0, adminUp: 0 };
  const upRatio = summary.total ? Math.round((summary.up / summary.total) * 100) : 0;

  return (
    <div style={{ marginTop: 20, display: 'grid', gap: 12 }}>
      <div className="panelHead">
        <h2>SNMP Live Status</h2>
        <button className="secondary" type="button" onClick={() => setRefreshNonce((value) => value + 1)}>
          <RefreshCw size={16} /> Refresh panel
        </button>
      </div>
      {loading && <div className="inlineInfo">Loading SNMP details...</div>}
      {error && <div className="inlineInfo" style={{ background: '#fff0f0', color: '#9f2d2d' }}>{error}</div>}
      {overview && !loading && (
        <>
          <div className="grid two" style={{ gap: 12 }}>
            <div className="metric">
              <Activity size={22} />
              <span>Reachability</span>
              <strong>{overview.reachable ? 'Reachable' : 'Offline'}</strong>
            </div>
            <div className="metric">
              <Network size={22} />
              <span>Ports Up</span>
              <strong>{summary.up}/{summary.total}</strong>
            </div>
          </div>
          <div className="table">
            <div className="auditItem">
              <div>
                <strong>{overview.device?.systemName || device.name}</strong>
                <small>{overview.device?.description || `${device.vendor || 'Unknown vendor'} / ${device.ip_address || 'No IP'}`}</small>
              </div>
            </div>
            <div className="auditItem">
              <div>
                <strong>Uptime / Latency</strong>
                <small>{formatSnmpUptime(overview.device?.uptimeTicks)} · {overview.latencyMs} ms</small>
              </div>
            </div>
          </div>
          <div>
            <strong>Port health</strong>
            <div style={{ marginTop: 8, height: 12, background: '#d9e4ea', borderRadius: 999, overflow: 'hidden' }}>
              <div style={{ width: `${upRatio}%`, height: '100%', background: 'linear-gradient(90deg, #177245, #23a45e)' }} />
            </div>
            <small style={{ display: 'block', marginTop: 6, color: '#52606d' }}>
              Up: {summary.up} · Down: {summary.down} · Admin up: {summary.adminUp}
            </small>
          </div>
          <div className="table">
            {overview.ports?.map((port) => (
              <div className="row" key={port.index}>
                <span>
                  {port.name}
                  <small>{port.description || `Port ${port.index}`}</small>
                </span>
                <strong className={port.isUp ? 'success' : 'failed'}>
                  {port.operStatus}
                </strong>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function BackupsView({ devices, backups, selectedDevice, setSelectedDevice, manualConfig, setManualConfig, onPull, onManual, onDownload, onChanged }) {
  const [viewedBackup, setViewedBackup] = useState(null);
  const [backupText, setBackupText] = useState('');
  const visibleBackups = selectedDevice ? backups.filter((backup) => backup.device_id === selectedDevice.id) : backups;
  async function viewBackup(backup) {
    const full = await api(`/backups/${backup.id}`);
    setViewedBackup({ ...backup, ...full });
    setBackupText(full.content || '');
  }
  async function deleteBackup(backup) {
    const ok = window.confirm(`Delete backup #${backup.backup_no || backup.id} for ${backup.device_name}?`);
    if (!ok) return;
    await api(`/backups/${backup.id}`, { method: 'DELETE' });
    setViewedBackup(null);
    setBackupText('');
    await onChanged();
  }
  return (
    <section className="grid two">
      <Panel title="Create Backup">
        <Select label="Device" value={selectedDevice?.id || ''} onChange={(id) => setSelectedDevice(devices.find((device) => device.id === Number(id)))} options={devices.map((device) => ({ label: device.name, value: device.id }))} />
        <div className="buttonRow">
          <button className="primary" disabled={!selectedDevice} onClick={() => onPull(selectedDevice)}><RefreshCw size={16} /> Pull</button>
        </div>
        <textarea placeholder="Paste configuration for manual backup" value={manualConfig} onChange={(event) => setManualConfig(event.target.value)} />
        <div className="buttonRow">
          <button className="secondary" disabled={!selectedDevice || !manualConfig} onClick={() => onManual()}>Save local</button>
        </div>
      </Panel>
      <Panel title="Backup Versions">
        <div className="table">
          {visibleBackups.map((backup) => (
            <div className="row backup" key={backup.id}>
                <span>#{backup.backup_no || backup.id} {backup.device_name}<small>{backup.created_at} · {backup.content_hash?.slice(0, 10)}</small></span>
                <div className="rowActions">
                  <button className="iconButton" title="Download backup" onClick={() => onDownload(backup)}><Download size={16} /></button>
                  <button className="iconButton" title="View backup" onClick={() => viewBackup(backup)}><Eye size={16} /></button>
                  <button className="iconButton dangerIcon" title="Delete backup" onClick={() => deleteBackup(backup)}><Trash2 size={16} /></button>
                </div>
              </div>
          ))}
        </div>
        {viewedBackup && (
          <div className="backupViewer">
            <div className="panelHead">
              <h2>Backup #{viewedBackup.backup_no || viewedBackup.id}</h2>
              <button className="secondary" onClick={() => { setViewedBackup(null); setBackupText(''); }}>Close</button>
            </div>
            <pre className="configPreview">{backupText || 'No configuration text.'}</pre>
          </div>
        )}
      </Panel>
    </section>
  );
}

function TemplatesView({ templates, templateForm, setTemplateForm, selectedTemplate, onSelect, onNew, onSubmit, onDelete }) {
  return (
    <section className="grid two wideLeft">
      <Panel title="Vendor Templates" action={<button className="secondary" onClick={onNew}><Plus size={16} /> New</button>}>
        <div className="table">
          {templates.length === 0 && <div className="inlineInfo">Templates are loading. If this stays empty, press refresh once.</div>}
          {templates.map((template) => (
            <button className="templateItem" key={template.id} onClick={() => onSelect(template)}>
              <span>{template.name}<small>{template.vendor} / {template.device_type}</small></span>
              <Wrench size={18} />
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={selectedTemplate ? 'Edit Template' : 'Add Template'}>
        <form className="form" onSubmit={onSubmit}>
          <Input label="Template name" value={templateForm.name} onChange={(name) => setTemplateForm({ ...templateForm, name })} />
          <div className="split">
            <Input label="Vendor" value={templateForm.vendor} onChange={(vendor) => setTemplateForm({ ...templateForm, vendor })} />
            <Select label="Device type" value={templateForm.deviceType} onChange={(deviceType) => setTemplateForm({ ...templateForm, deviceType })} options={['any', 'switch', 'router', 'firewall', 'other']} />
          </div>
          <label className="field">
            <span>Paging commands</span>
            <textarea className="smallTextArea" value={templateForm.pagingCommands} onChange={(event) => setTemplateForm({ ...templateForm, pagingCommands: event.target.value })} />
          </label>
          <label className="field">
            <span>Backup commands</span>
            <textarea className="smallTextArea" value={templateForm.backupCommands} onChange={(event) => setTemplateForm({ ...templateForm, backupCommands: event.target.value })} />
          </label>
          <Input label="Notes" value={templateForm.notes} onChange={(notes) => setTemplateForm({ ...templateForm, notes })} />
          <div className="buttonRow">
            <button className="primary" type="submit"><Save size={16} /> Save template</button>
            {selectedTemplate && <button className="secondary dangerOutline" type="button" onClick={() => onDelete(selectedTemplate)}><Trash2 size={16} /> Delete</button>}
          </div>
        </form>
      </Panel>
    </section>
  );
}

function AuditView({ audit }) {
  return <Panel title="Audit Log"><div className="table">{audit.map((item) => <div className="row" key={item.id}><span>{item.action}<small>{item.device_name || 'System'} · {item.user_name || 'Unknown'} · {item.created_at}</small></span><strong className={item.status}>{item.status}</strong></div>)}</div></Panel>;
}

function UsersView({ users, reload, currentUser, setNotice }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'operator', phone: '' });
  async function createUser(event) {
    event.preventDefault();
    await api('/auth/users', { method: 'POST', body: JSON.stringify(form) });
    setForm({ name: '', email: '', password: '', role: 'operator', phone: '' });
    setNotice('User created');
    reload();
  }
  async function deleteUser(user) {
    if (!user || user.id === currentUser?.id) return;
    const ok = window.confirm(`Delete user ${user.name}?`);
    if (!ok) return;
    try {
      await api(`/auth/users/${user.id}`, { method: 'DELETE' });
      setNotice(`${user.name} deleted`);
      reload();
    } catch (error) {
      setNotice(error.message || 'User delete failed');
    }
  }
  return (
    <section className="grid two">
      <Panel title="Create User">
        <form className="form" onSubmit={createUser}>
          <Input label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
          <Input label="Email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
          <Input label="Password" type="password" value={form.password} onChange={(password) => setForm({ ...form, password })} />
          <Select label="Role" value={form.role} onChange={(role) => setForm({ ...form, role })} options={['operator', 'admin']} />
          <button className="primary" type="submit"><Plus size={16} /> Create</button>
        </form>
      </Panel>
      <Panel title="Users">
        <div className="table">{users.map((row) => <div className="row" key={row.id}><span>{row.name}<small>{row.email}</small></span><div className="rowActions">{row.id !== currentUser?.id && <button className="iconButton dangerIcon" title="Delete user" onClick={() => deleteUser(row)}><Trash2 size={16} /></button>}<strong>{row.role}</strong></div></div>)}</div>
      </Panel>
    </section>
  );
}

function ProfileView({ user, setUser, setNotice }) {
  const [profile, setProfile] = useState(user);
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '' });
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  async function saveProfile(event) {
    event.preventDefault();
    setIsSavingProfile(true);
    try {
      await api('/auth/me', { method: 'PUT', body: JSON.stringify(profile) });
      const nextUser = {
        ...user,
        ...profile,
        email: String(profile.email || '').trim().toLowerCase()
      };
      localStorage.setItem('netconfig_user', JSON.stringify(nextUser));
      setUser(nextUser);
      setProfile(nextUser);
      setNotice('Profile updated successfully');
    } catch (error) {
      setNotice(error.message || 'Profile update failed');
    } finally {
      setIsSavingProfile(false);
    }
  }
  async function changePassword(event) {
    event.preventDefault();
    setIsChangingPassword(true);
    try {
      await api('/auth/me/password', { method: 'PUT', body: JSON.stringify(password) });
      setPassword({ currentPassword: '', newPassword: '' });
      setNotice('Password changed successfully');
    } catch (error) {
      setNotice(error.message || 'Password change failed');
    } finally {
      setIsChangingPassword(false);
    }
  }
  return (
    <section className="grid two">
      <Panel title="Profile">
        <form className="form" onSubmit={saveProfile}>
          <Input label="Name" value={profile.name || ''} onChange={(name) => setProfile({ ...profile, name })} />
          <Input label="Email" value={profile.email || ''} onChange={(email) => setProfile({ ...profile, email })} />
          <Input label="Phone" value={profile.phone || ''} onChange={(phone) => setProfile({ ...profile, phone })} />
          <Input label="Notes" value={profile.notes || ''} onChange={(notes) => setProfile({ ...profile, notes })} />
          <button className="primary" type="submit" disabled={isSavingProfile}>
            <Save size={16} /> {isSavingProfile ? 'Saving...' : 'Save'}
          </button>
        </form>
      </Panel>
      <Panel title="Password">
        <form className="form" onSubmit={changePassword}>
          <Input label="Current password" type="password" value={password.currentPassword} onChange={(currentPassword) => setPassword({ ...password, currentPassword })} />
          <Input label="New password" type="password" value={password.newPassword} onChange={(newPassword) => setPassword({ ...password, newPassword })} />
          <button className="primary" type="submit" disabled={isChangingPassword}>
            <KeyRound size={16} /> {isChangingPassword ? 'Changing...' : 'Change'}
          </button>
        </form>
      </Panel>
    </section>
  );
}

function StatusDot({ status }) {
  const state = status?.status || 'checking';
  const title = status?.message || 'Checking connection';
  return <span className={`statusDot ${state}`} title={title} aria-label={state} />;
}

function StatusLabel({ status }) {
  const state = status?.status || 'checking';
  const text = state === 'online' ? 'Active' : state === 'offline' ? 'Inactive' : 'Checking';
  return <span className={`statusText ${state}`}>{text}</span>;
}

function Panel({ title, action, children, className = '' }) {
  return <section className={`panel ${className}`.trim()}><div className="panelHead"><h2>{title}</h2>{action}</div>{children}</section>;
}

function NavButton({ icon: Icon, label, active, onClick }) {
  return <button className={`nav ${active ? 'active' : ''}`} onClick={onClick}><Icon size={18} /> {label}</button>;
}

function Metric({ icon: Icon, label, value }) {
  return <div className="metric"><Icon size={22} /><span>{label}</span><strong>{value}</strong></div>;
}

function Input({ label, value, onChange, type = 'text' }) {
  return <label className="field"><span>{label}</span><input type={type} value={value || ''} onChange={(event) => onChange(event.target.value)} /></label>;
}

function Select({ label, value, onChange, options }) {
  const normalized = options.map((option) => typeof option === 'string' ? { label: option, value: option } : option);
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Select</option>
        {normalized.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

function findTemplateForDevice(templates, vendor, deviceType) {
  const normalizedVendor = String(vendor || '').trim().toLowerCase();
  const normalizedType = String(deviceType || 'any').trim().toLowerCase();
  if (!normalizedVendor) return null;
  return templates.find((template) => (
    String(template.vendor || '').trim().toLowerCase() === normalizedVendor
    && String(template.device_type || 'any').trim().toLowerCase() === normalizedType
  )) || templates.find((template) => (
    String(template.vendor || '').trim().toLowerCase() === normalizedVendor
    && String(template.device_type || 'any').trim().toLowerCase() === 'any'
  )) || null;
}

function formatSnmpUptime(ticks) {
  const totalSeconds = Math.max(0, Math.floor(Number(ticks || 0) / 100));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (!totalSeconds) return 'Uptime unavailable';
  return `${days}d ${hours}h ${minutes}m`;
}

function titleFor(view) {
  return {
    dashboard: 'Dashboard',
    devices: 'Device Inventory',
    backups: 'Configuration Backups',
    templates: 'Vendor Templates',
    audit: 'Audit Log',
    users: 'Admin Users',
    profile: 'My Profile'
  }[view];
}
