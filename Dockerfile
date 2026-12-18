FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gettext-base && rm -rf /var/lib/apt/lists/*
ARG FNN_VERSION=v0.10.1
ARG FNN_SHA256=a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7
RUN curl -fsSL -o /tmp/fnn.tgz "https://github.com/nervosnetwork/fiber/releases/download/${FNN_VERSION}/fnn_${FNN_VERSION}-x86_64-linux-portable.tar.gz" \
 && echo "${FNN_SHA256}  /tmp/fnn.tgz" | sha256sum -c - \
 && mkdir -p /opt/fnn && tar xzf /tmp/fnn.tgz -C /opt/fnn && ln -s /opt/fnn/fnn /usr/local/bin/fnn && ln -s /opt/fnn/fnn-cli /usr/local/bin/fnn-cli && rm /tmp/fnn.tgz \
 && fnn --version
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY services/settlement/package.json services/settlement/
RUN pnpm install --filter @tillshare/settlement --frozen-lockfile
COPY services/settlement services/settlement
COPY infra/testnet infra/testnet
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
EXPOSE 8080
CMD ["/app/infra/testnet/entrypoint.sh"]
