// Web Bluetooth heart-rate strap (standard GATT Heart Rate Service 0x180D).
// Works in Chrome/Edge on desktop & Android over HTTPS or localhost.

export function isBleSupported() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth;
}

// Parses the Heart Rate Measurement characteristic (0x2A37)
export function parseHeartRate(dataView) {
  const flags = dataView.getUint8(0);
  const is16bit = flags & 0x01;
  return is16bit ? dataView.getUint16(1, true) : dataView.getUint8(1);
}

export async function connectHeartRateStrap(onHeartRate, onDisconnect) {
  const device = await navigator.bluetooth.requestDevice({
    filters: [{ services: ['heart_rate'] }],
  });
  device.addEventListener('gattserverdisconnected', () => onDisconnect?.());

  const server = await device.gatt.connect();
  const service = await server.getPrimaryService('heart_rate');
  const characteristic = await service.getCharacteristic('heart_rate_measurement');
  await characteristic.startNotifications();
  characteristic.addEventListener('characteristicvaluechanged', (e) => {
    onHeartRate(parseHeartRate(e.target.value));
  });

  return {
    name: device.name || 'BLE HR Strap',
    disconnect: () => {
      if (device.gatt?.connected) device.gatt.disconnect();
    },
  };
}
