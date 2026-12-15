/**
 * tunnelService.js
 * Cloudflare Quick Tunnel Integration Service + Local LAN Fallback
 *
 * Exposes both the public https://*.trycloudflare.com URL (once tunnel registration completes)
 * and the local Wi-Fi LAN IP URL (http://<LAN_IP>:<PORT>/remote) so phones never scan localhost.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, exec } = require('child_process');

function getLocalLanIp() {
  try {
    const ifaces = os.networkInterfaces();
    const candidates = [];
    for (const [name, addrs] of Object.entries(ifaces)) {
      if (!Array.isArray(addrs)) continue;
      for (const addr of addrs) {
        if (!addr || addr.internal) continue;
        const isV4 = addr.family === 'IPv4' || addr.family === 4;
        if (!isV4 || addr.address.startsWith('169.254.')) continue;
        // Deprioritize virtual adapters (vEthernet / VMware / VirtualBox / Docker / WSL)
        const isVirtual = /vethernet|wsl|virtual|vmware|vbox|docker|tailscale|ZeroTier/i.test(name);
        candidates.push({ ip: addr.address, isVirtual });
      }
    }
    const physical = candidates.find(c => !c.isVirtual);
    return (physical || candidates[0] || {}).ip || null;
  } catch (_) {
    return null;
  }
}

function getCloudflaredBin() {
  if (process.env.CLOUDFLARED_BIN && fs.existsSync(process.env.CLOUDFLARED_BIN)) {
    return process.env.CLOUDFLARED_BIN;
  }
  const localCandidates = [
    path.join(__dirname, '../../bin/cloudflared.exe'),
    path.join(process.cwd(), 'bin', 'cloudflared.exe'),
    path.join(process.cwd(), 'cloudflared.exe'),
    path.join(__dirname, '../../bin/cloudflared'),
    path.join(process.cwd(), 'bin', 'cloudflared')
  ];
  for (const p of localCandidates) {
    if (fs.existsSync(p)) return p;
  }
  const defaultWinPaths = [
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe'
  ];
  for (const wp of defaultWinPaths) {
    if (process.platform === 'win32' && fs.existsSync(wp)) {
      return wp;
    }
  }
  return 'cloudflared';
}

class TunnelService {
  constructor(options = {}) {
    this.port = options.port || 3000;
    this.enabled = options.enabled !== undefined ? !!options.enabled : (process.env.ENABLE_TUNNEL !== 'false');
    this.child = null;
    this.url = null;
    this.registered = false;
    this.status = 'STOPPED'; // STOPPED, STARTING, REGISTERING, CONNECTED, ERROR, TERMINATED
    this.onUrlCallback = options.onUrl || null;
    this.restartTimeout = null;
    this.registrationFallbackTimer = null;
    this.isExplicitlyStopped = false;
    this.lastErrorLine = '';
  }

  _markConnected() {
    if (this.registrationFallbackTimer) {
      clearTimeout(this.registrationFallbackTimer);
      this.registrationFallbackTimer = null;
    }
    if (!this.url) return;
    const wasRegistered = this.registered && this.status === 'CONNECTED';
    this.registered = true;
    this.status = 'CONNECTED';
    if (!wasRegistered) {
      console.log(`[Tunnel] 🚀 Cloudflare Public Tunnel connected: ${this.url}`);
      if (this.onUrlCallback) {
        this.onUrlCallback(this.getInfo());
      }
    }
  }

  /**
   * Start cloudflared quick tunnel
   */
  start() {
    if (!this.enabled) {
      console.log('[Tunnel] Cloudflare Quick Tunnel disabled (ENABLE_TUNNEL=false).');
      this.status = 'STOPPED';
      return;
    }
    if (this.child) return;
    this.isExplicitlyStopped = false;
    this.registered = false;
    this.url = null;
    this.status = 'STARTING';
    this.lastErrorLine = '';

    const bin = getCloudflaredBin();
    console.log(`[Tunnel] Starting Cloudflare Quick Tunnel (${bin}) on port ${this.port}...`);

    try {
      this.child = spawn(bin, ['tunnel', '--url', `http://localhost:${this.port}`]);

      const handleOutput = (data) => {
        const text = data.toString();
        const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        if (lines.length > 0) {
          this.lastErrorLine = lines[lines.length - 1];
        }

        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match) {
          const foundUrl = match[0].trim();
          if (this.url !== foundUrl) {
            this.url = foundUrl;
            this.status = 'REGISTERING';
            console.log(`[Tunnel] Quick Tunnel URL assigned: ${this.url} (waiting for edge registration...)`);
            if (this.registrationFallbackTimer) clearTimeout(this.registrationFallbackTimer);
            this.registrationFallbackTimer = setTimeout(() => {
              if (this.url && !this.registered && !this.isExplicitlyStopped) {
                this._markConnected();
              }
            }, 3000);
            if (this.registrationFallbackTimer.unref) this.registrationFallbackTimer.unref();
          }
        }

        if (this.url && /Registered tunnel connection/i.test(text)) {
          this._markConnected();
        }
      };

      this.child.stdout.on('data', handleOutput);
      this.child.stderr.on('data', handleOutput);

      this.child.on('close', (code) => {
        console.warn(`[Tunnel] cloudflared exited (code ${code})${this.lastErrorLine ? ': ' + this.lastErrorLine : ''}`);
        this.child = null;
        this.registered = false;
        this.url = null;
        if (this.registrationFallbackTimer) {
          clearTimeout(this.registrationFallbackTimer);
          this.registrationFallbackTimer = null;
        }
        if (!this.isExplicitlyStopped) {
          this.status = 'STARTING';
          if (this.onUrlCallback) this.onUrlCallback(this.getInfo());
          this.restartTimeout = setTimeout(() => this.start(), 5000);
        } else {
          this.status = 'STOPPED';
        }
      });

      this.child.on('error', (err) => {
        console.error('[Tunnel] Error launching cloudflared:', err.message);
        this.lastErrorLine = err.message;
        this.status = 'ERROR';
      });
    } catch (err) {
      console.error('[Tunnel] Exception launching tunnel:', err.message);
      this.lastErrorLine = err.message;
      this.status = 'ERROR';
    }
  }

  /**
   * Get current tunnel & local LAN connection details
   */
  getInfo() {
    const lanIp = getLocalLanIp();
    const lanRemoteUrl = lanIp ? `http://${lanIp}:${this.port}/remote` : null;
    const isConnected = this.status === 'CONNECTED' && !!this.url && this.registered;
    return {
      active: isConnected,
      registered: this.registered,
      status: this.status,
      tunnelUrl: isConnected ? this.url : null,
      dashboardUrl: isConnected ? `${this.url}/dashboard` : null,
      remoteUrl: isConnected ? `${this.url}/remote` : null,
      lanIp,
      lanRemoteUrl
    };
  }

  /**
   * Stop the tunnel process
   */
  stop() {
    this.isExplicitlyStopped = true;
    this.registered = false;
    this.status = 'TERMINATED';
    if (this.restartTimeout) {
      clearTimeout(this.restartTimeout);
      this.restartTimeout = null;
    }
    if (this.registrationFallbackTimer) {
      clearTimeout(this.registrationFallbackTimer);
      this.registrationFallbackTimer = null;
    }
    if (this.child) {
      const pid = this.child.pid;
      try {
        if (process.platform === 'win32' && pid) {
          exec(`taskkill /pid ${pid} /T /F`, () => {});
        } else {
          this.child.kill('SIGTERM');
        }
      } catch (_) {}
      this.child = null;
    }
    console.log('[Tunnel] Cloudflare tunnel stopped.');
  }
}

module.exports = TunnelService;
