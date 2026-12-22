FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1
WORKDIR /service/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY backend/alembic.ini ./
COPY backend/alembic ./alembic
COPY contracts/abi /service/contracts/abi
COPY contracts/deployments/giwa-sepolia-grant.json \
     contracts/deployments/giwa-sepolia-grant-integration.json \
     contracts/deployments/giwa-sepolia-deck8.json \
     contracts/deployments/giwa-sepolia-deck8-evidence.json /service/contracts/deployments/

RUN useradd --create-home --uid 10001 api
USER api
EXPOSE 8000
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --workers 1"]
