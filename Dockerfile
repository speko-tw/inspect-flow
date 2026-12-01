# 已由 Docker Hub 官方 registry 即時查證多平台映像索引 digest。
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS frontend-build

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

FROM ghcr.io/astral-sh/uv:0.11.23@sha256:d0a0a753ab981624b49c97abc98821c1c09f4ca69d1ef5cee69c501be3d88479 AS uv

FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS backend-build
COPY --from=uv /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /src/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY backend/ ./

FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS runtime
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
