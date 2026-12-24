FROM mcr.microsoft.com/playwright:v1.58.2-noble
ENV NODE_ENV=production BOT_HOST=0.0.0.0 BOT_PORT=4179 DISPLAY=:99 BOT_PROFILE_DIR=/data/profile BOT_WORKFLOW_FILE=/data/workflow.json
WORKDIR /app
USER root
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xvfb x11vnc novnc websockify && rm -rf /var/lib/apt/lists/*
COPY salutejazz-bot/package.json ./package.json
RUN npm install --omit=dev
COPY salutejazz-bot/src ./src
COPY salutejazz-bot/public ./public
COPY salutejazz-bot/docker-entrypoint.sh /usr/local/bin/bcs-salutejazz-entrypoint
RUN chmod 0755 /usr/local/bin/bcs-salutejazz-entrypoint && mkdir -p /data/profile /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix && chown -R pwuser:pwuser /data
USER pwuser
EXPOSE 4179 6080
HEALTHCHECK --interval=30s --timeout=10s --retries=3 CMD-SHELL xdpyinfo -display :99 >/dev/null 2>&1 && node -e "const net=require('node:net');const tcp=p=>new Promise((resolve,reject)=>{const s=net.connect(p,'127.0.0.1',()=>{s.end();resolve()});s.once('error',reject)});Promise.all([fetch('http://127.0.0.1:4179/healthz').then(r=>{if(!r.ok)throw Error('healthz')}),tcp(5900),tcp(6080)]).then(()=>process.exit(0)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/bcs-salutejazz-entrypoint"]
