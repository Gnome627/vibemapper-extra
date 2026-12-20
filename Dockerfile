FROM python:3.12-alpine
WORKDIR /app
COPY static/ /app/
USER 10001
CMD ["python", "-m", "http.server", "8765"]
