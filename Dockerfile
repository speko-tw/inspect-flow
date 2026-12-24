# 已由 Docker Hub 官方 registry 即時查證多平台映像索引 digest（2026-12-24 更新：
# python:3.12-slim 與 node:24-alpine 取同標籤最新版，排除可修正的高風險套件漏洞；
# 之後更新 digest 要重跑映像掃描與 report-pdf 轉檔驗收）。
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS frontend-build

WORKDIR /src/frontend
COPY VERSION /src/VERSION
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
COPY backend/app/permission_codes.json /src/backend/app/permission_codes.json
ARG INSPECTFLOW_COMMIT
ENV INSPECTFLOW_COMMIT=$INSPECTFLOW_COMMIT
# .vite 只供建置分析，不應將內部 chunk 對照表發布給用戶端。
RUN npm run build && rm -rf dist/.vite

FROM ghcr.io/astral-sh/uv:0.13.14@sha256:c27ad011934a5ce853963fef628d402706dac38f6621bf9ccdae416e8fb225e8 AS uv

FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS backend-build
COPY --from=uv /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /src/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY backend/ ./

FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS runtime
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    INSPECTFLOW_DATABASE_URL=sqlite:////data/inspectflow.db \
    INSPECTFLOW_STATIC_DIR=/app/static
ARG INSPECTFLOW_COMMIT
ENV INSPECTFLOW_COMMIT=$INSPECTFLOW_COMMIT
WORKDIR /app
# RPT-R17：Writer 無需 GUI；Noto CJK 包含 TC，保留 Debian copyright/OFL。
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tzdata libreoffice-writer fonts-noto-cjk fontconfig \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/*
# 固定 UID/GID 讓 bind mount 搬機後仍能預先配置最小寫入權限。
RUN groupadd --system --gid 999 inspectflow \
    && useradd --system --uid 999 --gid 999 --home-dir /app inspectflow \
    && mkdir -p /data /uploads /app/static \
    && chown -R inspectflow:inspectflow /data /uploads
COPY --from=backend-build /opt/venv /opt/venv
COPY --from=backend-build /src/backend /app
COPY VERSION /VERSION
COPY --from=frontend-build \
    /src/frontend/dist /app/static
# 明確補齊讀取及目錄穿越權限，不依賴 build 來源的 umask。
RUN chmod -R a+rX /opt/venv /app /VERSION
USER inspectflow
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

# 只供 RPT-AC16 驗收；Poppler 不放進正式 runtime。
FROM runtime AS converter-test
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils \
    && rm -rf /var/lib/apt/lists/*
USER inspectflow

FROM runtime AS production
