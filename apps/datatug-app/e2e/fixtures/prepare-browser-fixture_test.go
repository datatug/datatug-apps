package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/datatug/datatug-cli/pkg/api"
	"github.com/datatug/datatug-cli/pkg/detective"
	"github.com/datatug/datatug-core/pkg/sessioncontext"
)

func sqlitePath(t *testing.T) string {
	t.Helper()
	path := os.Getenv("CHINOOK_SQLITE")
	if path == "" {
		t.Fatal("CHINOOK_SQLITE must name the app's pinned showcase/chinook.sqlite")
	}
	return path
}

func TestPrepareBrowserFixture(t *testing.T) {
	root := filepath.Join(t.TempDir(), "project-fixture")
	args := []string{"--root", root, "--sqlite", sqlitePath(t)}
	if err := run(args, os.ReadFile, createFixture); err != nil {
		t.Fatal(err)
	}
	read := func(name string, dst any) {
		t.Helper()
		body, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(body, dst); err != nil {
			t.Fatal(err)
		}
	}
	var req api.SessionDetectiveRequest
	var caps api.SessionContextCapabilities
	var scope api.SessionDetectiveOperationScope
	read("request.json", &req)
	read("capabilities.json", &caps)
	read("operation-scope.json", &scope)
	if req.ExpectedVersion != 2 || req.ExpectedContextSetID == "" || req.SessionID != "native-fixture-session" ||
		req.CaseID != "native-fixture-case" || req.CheckID != "invoice-check" || len(req.Attachments) != 1 ||
		len(req.Bindings) != 1 || req.Bindings[0].InputName != "InvoiceId" || req.Bindings[0].RevisionID != req.Attachments[0].RevisionID {
		t.Fatalf("unexpected generated request: %+v", req)
	}
	if !caps.NativeDetective || caps.ActorID != fixtureActor || caps.ProjectID != fixtureID || caps.OperationScope == nil ||
		*caps.OperationScope != scope || caps.Environments[0].QuerySources[0].FixtureSHA256 != chinookSHA256 {
		t.Fatalf("unexpected capabilities: %+v", caps)
	}
	for _, path := range []string{"project/checks/invoice-check.json", "project/queries/invoice-detail.query.json", "project/queries/invoice-detail.query.tugql", "private/detective/*/cases/native-fixture-case.json", "private/session-context/*/sessions.sqlite"} {
		if names, err := filepath.Glob(filepath.Join(root, path)); err != nil || len(names) != 1 {
			t.Fatalf("expected one %s, got %v (%v)", path, names, err)
		}
	}
	if err := run(args, os.ReadFile, createFixture); err == nil || !strings.Contains(err.Error(), "existing") {
		t.Fatalf("accepted overwriting fixture: %v", err)
	}
	read("request.json", &req)
}

func TestFixtureInputAndCleanup(t *testing.T) {
	args, originalExit := os.Args, exit
	t.Cleanup(func() { os.Args, exit = args, originalExit })
	code := 0
	os.Args, exit = []string{"prepare-browser-fixture"}, func(n int) { code = n }
	main()
	if code != 2 {
		t.Fatalf("missing arguments exited %d", code)
	}
	dir := t.TempDir()
	root := filepath.Join(dir, "new")
	file := filepath.Join(dir, "file")
	if err := os.WriteFile(file, []byte("wrong"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ root, sqlite, want string }{
		{"/", file, "filesystem root"},
		{filepath.Join(file, "child"), file, "inspect --root"},
		{root, root, "inspect --sqlite"},
		{root, dir, "regular"},
		{root, file, "regular"},
		{filepath.Join(root, "child"), sqlitePath(t), "create new --root"},
	} {
		if err := run([]string{"--root", tc.root, "--sqlite", tc.sqlite}, os.ReadFile, createFixture); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("wanted %q, got %v", tc.want, err)
		}
	}
	input := []string{"--root", root, "--sqlite", sqlitePath(t)}
	for _, tc := range []struct {
		body []byte
		err  error
		want string
	}{
		{nil, os.ErrPermission, "read --sqlite"},
		{[]byte("truncated"), nil, "size mismatch"},
		{make([]byte, chinookByteSize), nil, "checksum mismatch"},
	} {
		err := run(input, func(string) ([]byte, error) { return tc.body, tc.err }, createFixture)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("wanted %q, got %v", tc.want, err)
		}
	}
	err := run(input, os.ReadFile, func(path string, _ []byte) error {
		if err := os.WriteFile(filepath.Join(path, "partial"), nil, 0600); err != nil {
			t.Fatal(err)
		}
		return os.ErrPermission
	})
	if !errors.Is(err, os.ErrPermission) {
		t.Fatalf("lost cause: %v", err)
	}
	if _, err := os.Stat(root); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("partial root survived: %v", err)
	}
	if err := saveJSON(file, make(chan int)); err == nil {
		t.Fatal("accepted non-JSON value")
	}
}

// Relative paths cannot be resolved when a temporary working directory
// has disappeared. No project data may be touched in either case.
func TestFixturePathResolution(t *testing.T) {
	original := absolutePath
	t.Cleanup(func() { absolutePath = original })
	absolutePath = func(name string) (string, error) {
		if name == "relative" {
			return "", os.ErrNotExist
		}
		return original(name)
	}
	for _, arg := range []string{"--root", "--sqlite"} {
		root := filepath.Join(t.TempDir(), "new")
		if arg == "--root" {
			root = "relative"
		}
		if err := run([]string{"--root", root, "--sqlite", "relative"}, os.ReadFile, createFixture); err == nil || !strings.Contains(err.Error(), "resolve "+arg) {
			t.Fatalf("%s: %v", arg, err)
		}
	}
}

// Use real file-store failures. A directory obstructs a file and vice
// versa. Each assertion checks which operation actually encountered it.
func TestFixtureStorageFailures(t *testing.T) {
	sqlite, err := os.ReadFile(sqlitePath(t))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path, want string
		directory  bool
	}{
		{"private", "private", false},
		{"project/policies", "policies", false},
		{"project/chinook.sqlite", "chinook.sqlite", true},
		{"project/datatug-project.json", "save project", true},
		{"project/environments", "save environment", false},
		{"project/environments/local/catalogs", "save catalog", false},
		{"project/queries", "save query", false},
		{"project/connections", "connections", false},
		{"project/connections/demo-db.json", "demo-db.json", true},
		{"private/session-context", "resolve session", false},
		{"private/detective", "resolve session", false},
		{"project/checks", "save check", false},
		{"request.json", "request.json", true},
	} {
		t.Run(tc.path, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, tc.path)
			if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
				t.Fatal(err)
			}
			var err error
			if tc.directory {
				err = os.Mkdir(path, 0700)
			} else {
				err = os.WriteFile(path, nil, 0600)
			}
			if err != nil {
				t.Fatal(err)
			}
			if err := createFixture(root, sqlite); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected %q, got %v", tc.want, err)
			}
		})
	}
	t.Run("case already exists", func(t *testing.T) {
		root := t.TempDir()
		project := filepath.Join(root, "project")
		if err := os.Mkdir(project, 0700); err != nil {
			t.Fatal(err)
		}
		store, err := detective.NewLocalStore(fixtureID, project, filepath.Join(root, "private"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.SaveCase(t.Context(), detective.Case{ID: "native-fixture-case", Title: "Already here"}, fixtureActor, "create-case"); err != nil {
			t.Fatal(err)
		}
		if err := createFixture(root, sqlite); !errors.Is(err, detective.ErrConflict) || !strings.Contains(err.Error(), "save case") {
			t.Fatalf("existing case: %v", err)
		}
	})
}

type interruptedSession struct{ fail error }

func (s interruptedSession) Execute(_ context.Context, _ sessioncontext.Principal, cmd sessioncontext.Command) (sessioncontext.CommandResult, error) {
	if s.fail != nil && cmd.Action == s.fail.Error() {
		return sessioncontext.CommandResult{}, s.fail
	}
	return sessioncontext.CommandResult{}, nil
}
func (s interruptedSession) GetSnapshot(context.Context, sessioncontext.Principal, string) (sessioncontext.Snapshot, error) {
	return sessioncontext.Snapshot{}, s.fail
}

func TestInterruptedSession(t *testing.T) {
	caps := api.SessionContextCapabilities{}
	ref := sessioncontext.Principal{}
	if err := finishFixture(t.Context(), t.TempDir(), nil, ref, caps); err == nil || !strings.Contains(err.Error(), "not independently admitted") {
		t.Fatalf("empty metadata: %v", err)
	}
	caps.Subjects = []api.SessionContextSubject{{}}
	caps.Environments = []api.SessionContextEnvironment{{QuerySources: []api.SessionContextQuerySource{{}}}}
	if err := finishFixture(t.Context(), t.TempDir(), interruptedSession{}, ref, caps); err == nil || !strings.Contains(err.Error(), "open detective store") {
		t.Fatalf("missing project accepted: %v", err)
	}
	for _, action := range []string{"createSession", "putEntry", "snapshot"} {
		s := interruptedSession{errors.New(action)}
		if err := finishFixture(t.Context(), t.TempDir(), s, ref, caps); !errors.Is(err, s.fail) {
			t.Fatalf("%s: %v", action, err)
		}
	}
}
