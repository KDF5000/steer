package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	tspenv "code.byted.org/security/tsp-creds-provider-go/env"
	"code.byted.org/security/tsp-creds-provider-go/provider"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() error {
	if len(os.Args) != 2 || os.Args[1] != "fsopen.bytedance.net" {
		return errors.New("expected the Feishu OAuth audience fsopen.bytedance.net")
	}
	psm := strings.TrimSpace(os.Getenv("LOAD_SERVICE_PSM"))
	if psm == "" {
		return errors.New("LOAD_SERVICE_PSM is required")
	}
	site := os.Getenv("TSP_ENV")
	if site == "" {
		site = tspenv.ProdCN
	}
	runtime := os.Getenv("TSP_RUNTIME_ENV")
	if runtime == "" {
		runtime = tspenv.RuntimeEnvByteDance
	}
	tsp, err := provider.NewLarkCredentialsProvider(site, runtime, psm)
	if err != nil {
		return errors.New("could not initialize the TSP provider")
	}
	defer tsp.Close()
	token, err := tsp.RetrieveToken(context.Background(), os.Args[1])
	if err != nil || token == nil || token.Value == "" {
		return errors.New("could not retrieve the TSP assertion")
	}
	return json.NewEncoder(os.Stdout).Encode(token)
}
