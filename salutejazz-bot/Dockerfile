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
RUN chmod 0755 /usr/local/bin/bcs-salutejazz-entrypoint && mkdir -p /data/profile && chown -R pwuser:pwuser /data
USER pwuser
EXPOSE 4179 6080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:4179/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/bcs-salutejazz-entrypoint"]
