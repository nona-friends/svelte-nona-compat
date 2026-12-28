<script>
    import Alternatives from "./upstream/src/lib/components/chat/Alternatives.svelte";
    import { buildSubtree } from "./upstream/src/lib/utils/tree/buildSubtree.ts";
    import { addSibling } from "./upstream/src/lib/utils/tree/addSibling.ts";
    import { saveComposerDraft, takeComposerDraft } from "./upstream/src/lib/stores/composerDrafts.ts";

    function conversation(id, title, question, answer, followUp, replies) {
        const intro = id + "-intro";
        const prompt = id + "-prompt";
        const children = replies.map((_, index) => id + "-reply-" + index);
        const messages = [
            { id, from: "user", content: question, ancestors: [], children: [intro] },
            { id: intro, from: "assistant", content: answer, ancestors: [id], children: [prompt] },
            { id: prompt, from: "user", content: followUp, ancestors: [id, intro], children },
        ];
        replies.forEach((content, index) => {
            messages.push({
                id: children[index], from: "assistant", content,
                ancestors: [id, intro, prompt], children: [],
            });
        });
        return { rootMessageId: id, title, messages, last: children[0] };
    }

    const chats = [
        conversation("lisbon", "A weekend in Lisbon",
            "What can we do in Lisbon in two days?",
            "Explore the old town on Saturday and the riverfront on Sunday.",
            "Give us a quieter option for Sunday morning.",
            [
                "Take a morning ferry to Cacilhas and walk along the river.",
                "Visit the tile museum before lunch in the cloister.",
                "Pack a picnic for the gardens at Estrela.",
            ]),
        conversation("lunch", "Lunch for eight",
            "Help me plan a vegetarian team lunch.",
            "Serve a seasonal main dish with warm bread and a salad.",
            "Which main dish can I prepare the night before?",
            [
                "Make a chickpea stew and reheat it with fresh herbs.",
                "Layer a spinach lasagna and bake it the next day.",
            ]),
    ];

    let current = $state(0);
    let selected = $state(chats[0].last);
    let draft = $state("");
    let path = $derived(buildSubtree(chats[current], selected));
    let choices = $derived(path[2].children.slice());
    let valid = $derived(draft.trim().length > 0 && draft.length <= 72);

    function switchChat(index) {
        if (index === current) return;
        const previous = chats[current];
        previous.last = selected;
        saveComposerDraft(previous.rootMessageId, { draft, files: [], dashboardViews: [], paperQuotes: [] });
        current = index;
        selected = chats[index].last;
        draft = takeComposerDraft(chats[index].rootMessageId).draft;
    }

    function saveReply() {
        if (!valid) return;
        selected = addSibling(chats[current], { from: "assistant", content: draft.trim() }, selected);
        draft = "";
    }
</script>

<div>
    <section>
        <button onclick={() => switchChat(0)} disabled={current === 0}>Lisbon trip</button>
        <button onclick={() => switchChat(1)} disabled={current === 1}>Team lunch</button>
    </section>
    <p class="heading">{chats[current].title}</p>
    <p>You: {path[0].content}</p>
    <p>Assistant: {path[1].content}</p>
    <p>You: {path[2].content}</p>
    <p>Assistant: {path[3].content}</p>
    <Alternatives message={path[3]} alternatives={choices} onshowAlternateMsg={(event) => selected = event.id} />
    <p>Write an alternative reply or copy the selected one.</p>
    <input aria-label="Alternative reply" value={draft} oninput={(event) => draft = event.target.value} />
    <section>
        <button onclick={() => draft = path[3].content}>Copy reply</button>
        <button onclick={saveReply} disabled={!valid}>Save as branch</button>
        <button onclick={() => draft = ""} disabled={!draft}>Clear draft</button>
    </section>
    <p>{draft.length} / 72 characters. Drafts and new replies stay in this session.</p>
</div>
