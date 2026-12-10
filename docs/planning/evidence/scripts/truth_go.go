// Ground-truth extractor for Go files.
//
// Usage: go run truth_go.go <repo_root> <file1> <file2> ...
// Prints JSON: {file: {"symbols": [...], "imports": [...], "internal": [...]}}
//
// internal = repo directories (packages) each import resolves to, using the
// module path declared in <repo_root>/go.mod.
package main

import (
	"bufio"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
)

type sym struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	Line int    `json:"line"`
}

type imp struct {
	Source string `json:"source"`
	Line   int    `json:"line"`
}

type result struct {
	Symbols  []sym    `json:"symbols"`
	Imports  []imp    `json:"imports"`
	Internal []string `json:"internal"`
	Error    string   `json:"error,omitempty"`
}

func modulePath(root string) string {
	f, err := os.Open(filepath.Join(root, "go.mod"))
	if err != nil {
		return ""
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := strings.TrimSpace(s.Text())
		if strings.HasPrefix(line, "module ") {
			return strings.TrimSpace(strings.TrimPrefix(line, "module "))
		}
	}
	return ""
}

func main() {
	root := os.Args[1]
	mod := modulePath(root)
	out := map[string]result{}
	fset := token.NewFileSet()
	for _, rel := range os.Args[2:] {
		file, err := parser.ParseFile(fset, filepath.Join(root, rel), nil, 0)
		if err != nil {
			out[rel] = result{Error: err.Error()}
			continue
		}
		r := result{Symbols: []sym{}, Imports: []imp{}, Internal: []string{}}
		for _, d := range file.Decls {
			switch decl := d.(type) {
			case *ast.FuncDecl:
				kind := "function"
				if decl.Recv != nil {
					kind = "method"
				}
				r.Symbols = append(r.Symbols, sym{decl.Name.Name, kind, fset.Position(decl.Pos()).Line})
			case *ast.GenDecl:
				for _, spec := range decl.Specs {
					ts, ok := spec.(*ast.TypeSpec)
					if !ok {
						continue
					}
					kind := "type"
					switch ts.Type.(type) {
					case *ast.StructType:
						kind = "struct"
					case *ast.InterfaceType:
						kind = "interface"
					}
					r.Symbols = append(r.Symbols, sym{ts.Name.Name, kind, fset.Position(ts.Pos()).Line})
				}
			}
		}
		for _, is := range file.Imports {
			p := strings.Trim(is.Path.Value, "\"")
			r.Imports = append(r.Imports, imp{p, fset.Position(is.Pos()).Line})
			if mod != "" && (p == mod || strings.HasPrefix(p, mod+"/")) {
				dir := strings.TrimPrefix(strings.TrimPrefix(p, mod), "/")
				if dir == "" {
					dir = "."
				}
				r.Internal = append(r.Internal, dir)
			}
		}
		out[rel] = r
	}
	enc := json.NewEncoder(os.Stdout)
	_ = enc.Encode(out)
}
