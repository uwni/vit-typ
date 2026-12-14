<script>
  import FolderOpen from "@lucide/svelte/icons/folder-open";
  import Button from "./ui/Button.svelte";
  import Card from "./ui/Card.svelte";
  import CardHeader from "./ui/CardHeader.svelte";
  import CardTitle from "./ui/CardTitle.svelte";
  import CardDescription from "./ui/CardDescription.svelte";
  import CardContent from "./ui/CardContent.svelte";
  import { onMount } from "svelte";

  let { choose, done } = $props();
  let dialog, input;
  let error = $state("");
  const folder = decodeURIComponent(location.pathname.split("/").at(-2) || "");

  onMount(() => dialog.showModal());
  function select() {
    const missing = choose(input.files);
    input.value = "";
    if (missing) {
      error = "Missing " + missing + ". Choose the folder containing index.html.";
      return;
    }
    dialog.close();
    done();
  }
</script>

<dialog class="vit-ui vit-local" aria-labelledby="vit-open" bind:this={dialog} oncancel={e => e.preventDefault()}>
  <Card>
    <CardHeader>
      <CardTitle id="vit-open">Open this deck</CardTitle>
      <CardDescription>Choose the folder containing this page so the browser can read the slides locally.</CardDescription>
    </CardHeader>
    <CardContent class="grid gap-3">
      <input bind:this={input} type="file" webkitdirectory hidden onchange={select} />
      <Button onclick={() => input.click()}>
        <FolderOpen /><span class="truncate">{folder ? "Choose “" + folder + "”" : "Choose deck folder"}</span>
      </Button>
      <p role="status" class="text-sm text-destructive empty:hidden">{error}</p>
    </CardContent>
  </Card>
</dialog>
