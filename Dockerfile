FROM python:3.12-alpine
# У копии интерпретатора нет файловой привилегии для портов ниже 1024.
RUN cp -L /usr/local/bin/python /usr/local/bin/mapper-python
WORKDIR /app
COPY static/ /app/
USER 10001
CMD ["mapper-python", "-m", "http.server", "8765"]
