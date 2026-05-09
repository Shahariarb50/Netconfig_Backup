import { useEffect, useMemo, useState } from 'react';
import {
  Activity, Cable, Database, Eye, GitBranch, History, KeyRound, LogOut, Trash2,
  Network, Play, Plus, RefreshCw, Router, Save, Send, Shield, UserCog, Wrench
} from 'lucide-react';
import { api, clearSession, currentUser, setSession } from './api.js';

const emptyDevice = {
  name: '',
  ipAddress: '',
  deviceType: 'switch',
  vendor: '',
  model: '',
  connectionSource: 'server',
  protocol: 'ssh',
  port: 22,
  serialPath: '',
  baudRate: 9600,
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
  restoreModeCommand: '',
  saveCommand: '',
  notes: ''
};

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
  const [selectedBackup, setSelectedBackup] = useState(null);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [deviceForm, setDeviceForm] = useState(emptyDevice);
  const [templateForm, setTemplateForm] = useState(emptyTemplate);
  const [manualConfig, setManualConfig] = useState('');
  const [commandOutput, setCommandOutput] = useState('');
  const [notice, setNotice] = useState('');

  const metrics = useMemo(() => ({
    devices: devices.length,
    backups: backups.length,
    github: backups.filter((backup) => backup.github_commit).length,
    failures: audit.filter((item) => item.status === 'failed').length
  }), [devices, backups, audit]);

  useEffect(() => {
    if (!user) return;
    loadAll();
    loadStatuses();
    const timer = setInterval(loadStatuses, 15000);
    return () => clearInterval(timer);
  }, [user]);

  async function loadAll() {
    const [deviceRows, backupRows, auditRows, templateRows] = await Promise.all([
      api('/devices'),
      api('/backups'),
      api('/audit'),
      api('/templates')
    ]);
    setDevices(deviceRows);
    setBackups(backupRows);
    setAudit(auditRows);
    setTemplates(templateRows);
    if (user?.role === 'admin') setUsers(await api('/auth/users'));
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
    const path = selectedDevice ? `/devices/${selectedDevice.id}` : '/devices';
    const method = selectedDevice ? 'PUT' : 'POST';
    await api(path, { method, body: JSON.stringify(deviceForm) });
    setNotice(selectedDevice ? 'Device updated' : 'Device added');
    setSelectedDevice(null);
    setDeviceForm(emptyDevice);
    await loadAll();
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
    setNotice(`${device.name} deleted`);
    setSelectedDevice(null);
    setDeviceForm(emptyDevice);
    await loadAll();
    await loadStatuses();
  }

  async function pullBackup(device, pushGit = false) {
    try {
      setNotice(`Pulling config from ${device.name}`);
      const backup = await api(`/backups/device/${device.id}/pull`, {
        method: 'POST',
        body: JSON.stringify({ pushGit })
      });
      setNotice(`Backup saved #${backup.id}`);
      await loadAll();
    } catch (err) {
      setNotice(`Pull failed: ${err.message}`);
    }
  }

  async function saveManualBackup(pushGit = false) {
    if (!selectedDevice) return;
    const backup = await api(`/backups/device/${selectedDevice.id}/manual`, {
      method: 'POST',
      body: JSON.stringify({ content: manualConfig, pushGit })
    });
    setManualConfig('');
    setNotice(`Manual backup saved #${backup.id}`);
    await loadAll();
  }

  async function pushGithub(backup) {
    const result = await api(`/backups/${backup.id}/push-github`, { method: 'POST' });
    setNotice(`Pushed to GitHub commit ${result.commit}`);
    await loadAll();
  }

  async function restoreBackup() {
    if (!selectedBackup || !selectedDevice) return;
    const result = await api(`/backups/${selectedBackup.id}/restore/${selectedDevice.id}`, {
      method: 'POST',
      body: JSON.stringify({ source: selectedBackup.github_path ? 'github' : 'local' })
    });
    setCommandOutput(result.output || 'Restore command sent');
    setNotice(`Restore sent to ${selectedDevice.name}`);
    await loadAll();
  }

  async function testCommand(command) {
    if (!selectedDevice) return;
    const result = await api(`/devices/${selectedDevice.id}/test-command`, {
      method: 'POST',
      body: JSON.stringify({ command })
    });
    setCommandOutput(result.output);
  }

  async function autoSerial() {
    const port = await api('/devices/serial/ports/auto');
    setDeviceForm((form) => ({ ...form, protocol: 'serial', serialPath: port?.path || '' }));
  }

  if (!user) return <AuthScreen onLogin={setUser} />;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><Network size={26} /><span>NetConfig</span></div>
        <NavButton icon={Activity} label="Dashboard" active={view === 'dashboard'} onClick={() => setView('dashboard')} />
        <NavButton icon={Router} label="Devices" active={view === 'devices'} onClick={() => setView('devices')} />
        <NavButton icon={Database} label="Backups" active={view === 'backups'} onClick={() => setView('backups')} />
        <NavButton icon={Send} label="Restore" active={view === 'restore'} onClick={() => setView('restore')} />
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
                connectionSource: device.connection_source || 'server',
                serialPath: device.serial_path,
                baudRate: device.baud_rate,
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
            onPush={pushGithub}
            onChanged={loadAll}
          />
        )}
        {view === 'restore' && (
          <RestoreView
            devices={devices}
            backups={backups}
            selectedDevice={selectedDevice}
            setSelectedDevice={setSelectedDevice}
            selectedBackup={selectedBackup}
            setSelectedBackup={setSelectedBackup}
            commandOutput={commandOutput}
            onRestore={restoreBackup}
            onTest={testCommand}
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
                restoreModeCommand: template.restore_mode_command || '',
                saveCommand: template.save_command || '',
                notes: template.notes || ''
              });
            }}
            onNew={() => { setSelectedTemplate(null); setTemplateForm(emptyTemplate); }}
            onSubmit={saveTemplate}
            onDelete={deleteTemplate}
          />
        )}
        {view === 'audit' && <AuditView audit={audit} />}
        {view === 'users' && <UsersView users={users} reload={loadAll} />}
        {view === 'profile' && <ProfileView user={user} setUser={setUser} />}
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
        <Metric icon={GitBranch} label="Git commits" value={metrics.github} />
        <Metric icon={Activity} label="Failures" value={metrics.failures} />
      </section>
      <section className="grid two">
        <Panel title="Devices">
          <div className="table">
            {devices.slice(0, 8).map((device) => (
              <div className="row" key={device.id}>
                <span className="deviceNameLine"><StatusDot status={deviceStatuses[device.id]} />{device.name}</span><small>{device.protocol} {device.ip_address || device.serial_path}</small>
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
  return (
    <section className="grid two wideLeft">
      <Panel title="Inventory" action={<button className="secondary" onClick={onNew}><Plus size={16} /> New</button>}>
        <div className="deviceList">
          {devices.map((device) => (
            <button className="deviceItem" key={device.id} onClick={() => onSelect(device)}>
              <StatusDot status={deviceStatuses[device.id]} />
              <Router size={20} />
              <span>{device.name}<small>{device.vendor || device.device_type} / {device.ip_address || device.serial_path || 'No address'} / {device.protocol} / {device.connection_source === 'local_agent' ? 'local agent' : 'cloud'}</small></span>
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={selectedDevice ? 'Edit Device' : 'Add Device'}>
        <form className="form" onSubmit={onSubmit}>
          <Input label="Device name" value={deviceForm.name} onChange={(name) => setDeviceForm({ ...deviceForm, name })} />
          <Input label="IP address" value={deviceForm.ipAddress} onChange={(ipAddress) => setDeviceForm({ ...deviceForm, ipAddress })} />
          <div className="split">
            <Input label="Vendor" value={deviceForm.vendor} onChange={(vendor) => setDeviceForm({ ...deviceForm, vendor })} />
            <Select label="Device type" value={deviceForm.deviceType} onChange={(deviceType) => setDeviceForm({ ...deviceForm, deviceType })} options={['switch', 'router', 'firewall', 'other']} />
          </div>
          {matchedTemplate && <div className="inlineInfo">Template: {matchedTemplate.name}</div>}
          <Select label="Connect from" value={deviceForm.connectionSource} onChange={(connectionSource) => setDeviceForm({ ...deviceForm, connectionSource })} options={[{ label: 'Cloud server', value: 'server' }, { label: 'Local LAN agent', value: 'local_agent' }]} />
          <div className="split">
            <Select label="Protocol" value={deviceForm.protocol} onChange={(protocol) => setDeviceForm({ ...deviceForm, protocol, port: protocol === 'ssh' ? 22 : protocol === 'telnet' ? 23 : '' })} options={['ssh', 'telnet', 'serial']} />
            <Input label="Port" value={deviceForm.port || ''} onChange={(port) => setDeviceForm({ ...deviceForm, port })} />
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
          <div className="buttonRow">
            <button className="primary" type="submit"><Save size={16} /> Save device</button>
            {selectedDevice && <button className="secondary dangerOutline" type="button" onClick={() => onDelete(selectedDevice)}><Trash2 size={16} /> Delete</button>}
          </div>
        </form>
      </Panel>
    </section>
  );
}

function BackupsView({ devices, backups, selectedDevice, setSelectedDevice, manualConfig, setManualConfig, onPull, onManual, onPush, onChanged }) {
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
          <button className="primary" disabled={!selectedDevice} onClick={() => onPull(selectedDevice, false)}><RefreshCw size={16} /> Pull</button>
          <button className="secondary" disabled={!selectedDevice} onClick={() => onPull(selectedDevice, true)}><GitBranch size={16} /> Pull + GitHub</button>
        </div>
        <textarea placeholder="Paste configuration for manual backup" value={manualConfig} onChange={(event) => setManualConfig(event.target.value)} />
        <div className="buttonRow">
          <button className="secondary" disabled={!selectedDevice || !manualConfig} onClick={() => onManual(false)}>Save local</button>
          <button className="secondary" disabled={!selectedDevice || !manualConfig} onClick={() => onManual(true)}>Save + GitHub</button>
        </div>
      </Panel>
      <Panel title="Backup Versions">
        <div className="table">
          {visibleBackups.map((backup) => (
            <div className="row backup" key={backup.id}>
              <span>#{backup.backup_no || backup.id} {backup.device_name}<small>{backup.created_at} · {backup.content_hash?.slice(0, 10)}</small></span>
              <div className="rowActions">
                <button className="iconButton" title="View backup" onClick={() => viewBackup(backup)}><Eye size={16} /></button>
                <button className="iconButton" title="Push GitHub" onClick={() => onPush(backup)}><GitBranch size={16} /></button>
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

function RestoreView({ devices, backups, selectedDevice, setSelectedDevice, selectedBackup, setSelectedBackup, commandOutput, onRestore, onTest }) {
  return (
    <section className="restoreLayout">
      <Panel title="Restore Config" className="restoreCard">
        <div className="restoreForm">
          <Select label="Replacement device" value={selectedDevice?.id || ''} onChange={(id) => setSelectedDevice(devices.find((device) => device.id === Number(id)))} options={devices.map((device) => ({ label: `${device.name} (${device.protocol})`, value: device.id }))} />
          <Select label="Backup version" value={selectedBackup?.id || ''} onChange={(id) => setSelectedBackup(backups.find((backup) => backup.id === Number(id)))} options={backups.map((backup) => ({ label: `#${backup.backup_no || backup.id} ${backup.device_name} ${backup.created_at}`, value: backup.id }))} />
          <div className="restorePrimaryAction">
            <button className="primary danger" disabled={!selectedDevice || !selectedBackup} onClick={onRestore}><Send size={16} /> Restore to device</button>
          </div>
          <div className="restoreQuickActions">
            <button className="secondary" disabled={!selectedDevice} onClick={() => onTest('show version')}><Play size={16} /> show version</button>
            <button className="secondary" disabled={!selectedDevice} onClick={() => onTest('show running-config')}><Play size={16} /> show run</button>
          </div>
        </div>
      </Panel>
      <Panel title="Output" className="restoreOutput">
        <pre className="terminal">{commandOutput || 'Command output will appear here.'}</pre>
      </Panel>
    </section>
  );
}

function TemplatesView({ templates, templateForm, setTemplateForm, selectedTemplate, onSelect, onNew, onSubmit, onDelete }) {
  return (
    <section className="grid two wideLeft">
      <Panel title="Vendor Templates" action={<button className="secondary" onClick={onNew}><Plus size={16} /> New</button>}>
        <div className="table">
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
          <div className="split">
            <Input label="Restore mode command" value={templateForm.restoreModeCommand} onChange={(restoreModeCommand) => setTemplateForm({ ...templateForm, restoreModeCommand })} />
            <Input label="Save command" value={templateForm.saveCommand} onChange={(saveCommand) => setTemplateForm({ ...templateForm, saveCommand })} />
          </div>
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

function UsersView({ users, reload }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'operator', phone: '' });
  async function createUser(event) {
    event.preventDefault();
    await api('/auth/users', { method: 'POST', body: JSON.stringify(form) });
    setForm({ name: '', email: '', password: '', role: 'operator', phone: '' });
    reload();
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
        <div className="table">{users.map((row) => <div className="row" key={row.id}><span>{row.name}<small>{row.email}</small></span><strong>{row.role}</strong></div>)}</div>
      </Panel>
    </section>
  );
}

function ProfileView({ user, setUser }) {
  const [profile, setProfile] = useState(user);
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '' });
  async function saveProfile(event) {
    event.preventDefault();
    await api('/auth/me', { method: 'PUT', body: JSON.stringify(profile) });
    localStorage.setItem('netconfig_user', JSON.stringify(profile));
    setUser(profile);
  }
  async function changePassword(event) {
    event.preventDefault();
    await api('/auth/me/password', { method: 'PUT', body: JSON.stringify(password) });
    setPassword({ currentPassword: '', newPassword: '' });
  }
  return (
    <section className="grid two">
      <Panel title="Profile">
        <form className="form" onSubmit={saveProfile}>
          <Input label="Name" value={profile.name || ''} onChange={(name) => setProfile({ ...profile, name })} />
          <Input label="Phone" value={profile.phone || ''} onChange={(phone) => setProfile({ ...profile, phone })} />
          <Input label="Notes" value={profile.notes || ''} onChange={(notes) => setProfile({ ...profile, notes })} />
          <button className="primary" type="submit"><Save size={16} /> Save</button>
        </form>
      </Panel>
      <Panel title="Password">
        <form className="form" onSubmit={changePassword}>
          <Input label="Current password" type="password" value={password.currentPassword} onChange={(currentPassword) => setPassword({ ...password, currentPassword })} />
          <Input label="New password" type="password" value={password.newPassword} onChange={(newPassword) => setPassword({ ...password, newPassword })} />
          <button className="primary" type="submit"><KeyRound size={16} /> Change</button>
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

function titleFor(view) {
  return {
    dashboard: 'Dashboard',
    devices: 'Device Inventory',
    backups: 'Configuration Backups',
    restore: 'Restore Replacement',
    templates: 'Vendor Templates',
    audit: 'Audit Log',
    users: 'Admin Users',
    profile: 'My Profile'
  }[view];
}
