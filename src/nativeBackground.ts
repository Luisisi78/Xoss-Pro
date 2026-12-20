import { Capacitor, registerPlugin } from '@capacitor/core';

interface XossBackgroundPlugin {
  start(options?: { title?: string; content?: string }): Promise<void>;
  stop(): Promise<void>;
}

const NativeBackground = registerPlugin<XossBackgroundPlugin>('XossBackground');

export async function startBackgroundRecording(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    await NativeBackground.start({
      title: 'XOSS Pro está grabando',
      content: 'La conexión con tu banda se mantiene activa en segundo plano.'
    });
    return true;
  } catch {
    return false;
  }
}

export async function stopBackgroundRecording(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try { await NativeBackground.stop(); } catch { /* El servicio puede no estar activo. */ }
}
