FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip && python3 -m pip install --break-system-packages --no-cache-dir --upgrade yt-dlp && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json libsignal-6.0.0.tgz ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund
COPY runtime-patches ./runtime-patches
COPY ban.html ban.css ban.js recruitment.js recruitment-bank.js recruitment-ui.js summons.js identity-studio.js identity-ui.js public-releases.json upgrade-v5.js community-v5-ui.js server.js store.js recovery.js vip.js pairing-diagnostics.js community.js worker.js soundsticker.js bot-settings.js portal-v3.js ai-support.js ai-support-ui.js index.html app.js portal-v3-ui.js vip-ui.js cc4.js portal-hero.jpg vip-silver.svg vip-gold.svg vip-diamond.svg raymon-logo.svg raymon-icon.svg manifest.webmanifest service-worker.js style.css overdrive.css overdrive.js homepage-media.js homepage-media.css bot-runtime.tar.gz bot-runtime-version.json vv.js ./
RUN npm run build && test -s bot-runtime/assets/announcements.jpg && yt-dlp --version && node -e "require('./vv'); require('./store'); require('./worker')"
ENV NODE_ENV=production
CMD ["npm","start"]
