<script>
  import FolderOpen from "@lucide/svelte/icons/folder-open";
  import Link2 from "@lucide/svelte/icons/link-2";
  import Upload from "@lucide/svelte/icons/upload";
  import Button from "./ui/Button.svelte";
  import Card from "./ui/Card.svelte";
  import CardHeader from "./ui/CardHeader.svelte";
  import CardTitle from "./ui/CardTitle.svelte";
  import CardDescription from "./ui/CardDescription.svelte";
  import CardContent from "./ui/CardContent.svelte";
  import Input from "./ui/Input.svelte";
  import { filesFromDirectoryHandle, filesFromDrop, filesFromInput } from "./local.js";
  import { onMount } from "svelte";

  let { open, done } = $props();
  let dialog, input;
  let error = $state("");
  let busy = $state(false);
  let dragging = $state(false);
  let urlInput = $state("");
  const hosted = $derived(open.mode === "hosted");
  const folder = $derived(!hosted ? decodeURIComponent(location.pathname.split("/").at(-2) || "") : "");

  onMount(() => {
    error = open.error || "";
    dialog.showModal();
  });

  async function acceptFiles(fileMap) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      const problem = await open.openFiles(fileMap);
      if (problem) { error = problem; return; }
      dialog.close();
      done();
    } catch (err) {
      error = err?.message || "Could not open folder.";
    } finally {
      busy = false;
    }
  }

  async function pickFolder() {
    if (hosted && typeof window.showDirectoryPicker === "function") {
      try {
        const handle = await window.showDirectoryPicker({ mode: "read" });
        await acceptFiles(await filesFromDirectoryHandle(handle));
      } catch (err) {
        if (err?.name !== "AbortError") error = err?.message || "Could not read folder.";
      }
      return;
    }
    input.click();
  }

  function onInputChange() {
    const files = filesFromInput(input.files);
    input.value = "";
    if (files.size) acceptFiles(files);
  }

  async function onDrop(event) {
    event.preventDefault();
    dragging = false;
    if (!hosted) return;
    try {
      const files = await filesFromDrop(event.dataTransfer);
      if (files.size) await acceptFiles(files);
      else error = "Drop a compiled deck folder containing manifest.json.";
    } catch (err) {
      error = err?.message || "Could not read dropped folder.";
    }
  }

  function onOpenUrl(event) {
    event.preventDefault();
    const problem = open.openUrl(urlInput);
    if (problem) error = problem;
  }
</script>

<dialog class="vit-ui vit-local" aria-labelledby="vit-open" bind:this={dialog} oncancel={e => e.preventDefault()}>
  <Card>
    <CardHeader>
      <CardTitle id="vit-open">{hosted ? "Open a vit deck" : "Open this deck"}</CardTitle>
      <CardDescription>
        {#if hosted}
          Drop a compiled Typst bundle folder, choose one locally, or open a hosted deck URL.
        {:else}
          Choose the folder containing this page so the browser can read the slides locally.
        {/if}
      </CardDescription>
    </CardHeader>
    <CardContent class="grid gap-3">
      <input bind:this={input} type="file" webkitdirectory hidden onchange={onInputChange} />
      {#if hosted}
        <div
          role="region"
          aria-label="Drop deck folder"
          class="grid place-items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center text-sm transition-colors {dragging ? 'border-primary bg-accent/40' : 'border-border text-muted-foreground'}"
          ondragover={e => { e.preventDefault(); dragging = true; }}
          ondragleave={() => { dragging = false; }}
          ondrop={onDrop}
        >
          <Upload size={20} />
          <span>{dragging ? "Release to open deck" : "Drop compiled deck folder here"}</span>
          <Button variant="secondary" size="sm" disabled={busy} onclick={pickFolder}>
            <FolderOpen /><span>{busy ? "Reading…" : "Choose folder"}</span>
          </Button>
        </div>
        <form class="flex gap-2" onsubmit={onOpenUrl}>
          <Input type="url" placeholder="https://example.com/talk/" aria-label="Deck URL" bind:value={urlInput} />
          <Button type="submit" variant="outline" disabled={busy}><Link2 /><span>Open</span></Button>
        </form>
      {:else}
        <Button disabled={busy} onclick={pickFolder}>
          <FolderOpen /><span class="truncate">{folder ? "Choose “" + folder + "”" : "Choose deck folder"}</span>
        </Button>
      {/if}
      <p role="status" class="text-sm text-destructive empty:hidden">{error}</p>
    </CardContent>
  </Card>
</dialog>
