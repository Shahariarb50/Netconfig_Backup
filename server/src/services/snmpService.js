import snmp from 'net-snmp';

const OIDS = {
  sysDescr: '1.3.6.1.2.1.1.1.0',
  sysUpTime: '1.3.6.1.2.1.1.3.0',
  sysName: '1.3.6.1.2.1.1.5.0',
  ifName: '1.3.6.1.2.1.31.1.1.1.1',
  ifDescr: '1.3.6.1.2.1.2.2.1.2',
  ifAdminStatus: '1.3.6.1.2.1.2.2.1.7',
  ifOperStatus: '1.3.6.1.2.1.2.2.1.8'
};

function lastOidIndex(oid) {
  return String(oid || '').split('.').pop();
}

function snmpVersion(version) {
  const text = String(version || '2c').trim().toLowerCase();
  if (text === '1' || text === 'v1') return snmp.Version1;
  return snmp.Version2c;
}

function openSession(device) {
  return snmp.createSession(device.ip_address, device.snmp_community || 'public', {
    port: Number(device.snmp_port || 161),
    retries: 1,
    timeout: 2500,
    version: snmpVersion(device.snmp_version)
  });
}

function sessionGet(session, oids) {
  return new Promise((resolve, reject) => {
    session.get(oids, (error, varbinds) => {
      if (error) {
        reject(error);
        return;
      }
      const result = {};
      for (const varbind of varbinds) {
        if (snmp.isVarbindError(varbind)) {
          continue;
        }
        result[varbind.oid] = varbind.value;
      }
      resolve(result);
    });
  });
}

function sessionWalk(session, oid) {
  return new Promise((resolve, reject) => {
    const rows = [];
    session.subtree(oid, 20, (varbinds) => {
      for (const varbind of varbinds) {
        if (snmp.isVarbindError(varbind)) {
          continue;
        }
        rows.push(varbind);
      }
    }, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(rows);
    });
  });
}

function mapByIndex(varbinds) {
  const map = new Map();
  for (const varbind of varbinds) {
    map.set(lastOidIndex(varbind.oid), varbind.value);
  }
  return map;
}

function statusLabel(value) {
  const numeric = Number(value);
  return {
    1: 'up',
    2: 'down',
    3: 'testing',
    4: 'unknown',
    5: 'dormant',
    6: 'notPresent',
    7: 'lowerLayerDown'
  }[numeric] || 'unknown';
}

export async function getSnmpOverview(device) {
  if (!device?.snmp_enabled) {
    throw new Error('SNMP is not enabled for this device');
  }
  if (!device?.ip_address) {
    throw new Error('SNMP requires an IP address');
  }

  const session = openSession(device);
  const startedAt = Date.now();

  try {
    const system = await sessionGet(session, [OIDS.sysName, OIDS.sysDescr, OIDS.sysUpTime]);
    const [ifNames, ifDescrs, adminStatuses, operStatuses] = await Promise.all([
      sessionWalk(session, OIDS.ifName).catch(() => []),
      sessionWalk(session, OIDS.ifDescr).catch(() => []),
      sessionWalk(session, OIDS.ifAdminStatus).catch(() => []),
      sessionWalk(session, OIDS.ifOperStatus).catch(() => [])
    ]);

    const nameMap = mapByIndex(ifNames);
    const descrMap = mapByIndex(ifDescrs);
    const adminMap = mapByIndex(adminStatuses);
    const operMap = mapByIndex(operStatuses);

    const indexes = [...new Set([
      ...nameMap.keys(),
      ...descrMap.keys(),
      ...adminMap.keys(),
      ...operMap.keys()
    ])].sort((a, b) => Number(a) - Number(b));

    const ports = indexes
      .map((index) => {
        const operCode = operMap.get(index);
        const adminCode = adminMap.get(index);
        const operStatus = statusLabel(operCode);
        const adminStatus = statusLabel(adminCode);
        return {
          index: Number(index),
          name: String(nameMap.get(index) || descrMap.get(index) || `Port ${index}`),
          description: String(descrMap.get(index) || ''),
          adminStatus,
          operStatus,
          isUp: operStatus === 'up',
          isAdminUp: adminStatus === 'up'
        };
      })
      .filter((port) => port.name && port.name !== 'null');

    const adminUpPorts = ports.filter((port) => port.isAdminUp);
    const operUpPorts = ports.filter((port) => port.isUp);
    const downPorts = adminUpPorts.filter((port) => !port.isUp);

    return {
      reachable: true,
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      device: {
        ipAddress: device.ip_address,
        vendor: device.vendor || null,
        model: device.model || null,
        systemName: system[OIDS.sysName] ? String(system[OIDS.sysName]) : null,
        description: system[OIDS.sysDescr] ? String(system[OIDS.sysDescr]) : null,
        uptimeTicks: Number(system[OIDS.sysUpTime] || 0)
      },
      portSummary: {
        total: ports.length,
        adminUp: adminUpPorts.length,
        up: operUpPorts.length,
        down: downPorts.length
      },
      ports: ports.slice(0, 96)
    };
  } finally {
    session.close();
  }
}
