BIN := bin/app
GO ?= go
VERSION ::= 1.0
export CGO_ENABLED = 0

.PHONY: all build test \
        lint clean

all: build test ## Build and test

# Compile the binary
build: $(BIN)

$(BIN): main.go
	$(GO) build -o $@ .

test: ## Run the tests
	$(GO) test ./...

lint:
	golangci-lint run

%.o: %.c
	cc -c $<

app.o: app.c

clean:
	rm -rf bin

define HELP
fake: target
endef

run dev: build
	./$(BIN)

docker-build: VERSION = 2
