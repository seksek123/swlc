/**
 * tunnelService.js
 * Cloudflare Quick Tunnel Integration Service
 * 
 * Automatically creates and manages a zero-config Cloudflare Quick Tunnel
 * exposing the local server to a secure public https://*.trycloudflare.com URL.
 */

const fs = require('fs');
const path = require('path');
const { spawn, exec } = require('child_process');

function getCloudflaredBin() {
  if (process.env.CLOUDFLARED_BIN && fs.existsSync(process.env.CLOUDFLARED_BIN)) {
    return process.env.CLOUDFLARED_BIN;
  }
  // Check local project bin directory or root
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
    this.status = 'STOPPED'; // STOPPED, STARTING, CONNECTED, ERROR, TERMINATED
    this.onUrlCallback = options.onUrl || null;
    this.restartTimeout = null;
    this.isExplicitlyStopped = false;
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
    this.status = 'STARTING';
    const bin = getCloudflaredBin();
    console.log(`[Tunnel] Starting Cloudflare Quick Tunnel (${bin}) on port ${this.port}...`);

    try {
      this.child = spawn(bin, ['tunnel', '--url', `http://localhost:${this.port}`]);

      const handleOutput = (data) => {
        const text = data.toString();
        // Look for trycloudflare.com URL pattern
        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match) {
          const foundUrl = match[0].trim();
          if (this.url !== foundUrl) {
            this.url = foundUrl;
            this.status = 'CONNECTED';
            console.log(`[Tunnel] 🚀 Cloudflare Public Tunnel connected: ${this.url}`);
            if (this.onUrlCallback) {
              this.onUrlCallback(this.getInfo());
            }
          }
        }
      };

      this.child.stdout.on('data', handleOutput);
      this.child.stderr.on('data', handleOutput);

      this.child.on('close', (code) => {
        console.warn(`[Tunnel] cloudflared process exited with code ${code}`);
        this.child = null;
        if (!this.isExplicitlyStopped) {
          this.status = 'STARTING';
          this.restartTimeout = setTimeout(() => this.start(), 5000);
        } else {
          this.status = 'STOPPED';
        }
      });

      this.child.on('error', (err) => {
        console.error('[Tunnel] Error launching cloudflared:', err.message);
        this.status = 'ERROR';
      });
    } catch (err) {
      console.error('[Tunnel] Exception launching tunnel:', err.message);
      this.status = 'ERROR';
    }
  }

  /**
   * Get current tunnel connection details
   */
  getInfo() {
    return {
      active: this.status === 'CONNECTED' && !!this.url,
      status: this.status,
      tunnelUrl: this.url,
      dashboardUrl: this.url ? `${this.url}/dashboard` : null,
      remoteUrl: this.url ? `${this.url}/remote` : null
    };
  }

  /**
   * Stop the tunnel process
   */
  stop() {
    this.isExplicitlyStopped = true;
    this.status = 'TERMINATED';
    if (this.restartTimeout) {
      clearTimeout(this.restartTimeout);
      this.restartTimeout = null;
    }
    if (this.child) {
      const pid = this.child.pid;
      try {
        if (process.platform === 'win32' && pid) {
          exec(`taskkill /pid ${pid} /T /F`, () => {});
        } else {
          this.child.kill('SIGTERM');
        }
      } catch (e) {}
      this.child = null;
    }
    console.log('[Tunnel] Cloudflare tunnel stopped.');
  }
}

module.exports = TunnelService;
