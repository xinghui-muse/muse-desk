// 界面多语言：中文是源文案，英文/日语查表；内容译文走服务端
// 按所选语言缓存，这里只管界面字。语言存服务端 setting +
// 本地一份，首帧不闪。文案里称呼 Muse 的地方写 {muse}/
// {pronoun}/{userPronoun} 占位，按部署身份 deployment.ts 填，
// 代码不写死名字与代词；英文/日语译文同样用 {muse}。
import { deployment } from "./deployment";

export type UiLang = "zh" | "en" | "ja";

const DICT: Record<string, [string, string]> = {
  推荐: ["For you", "おすすめ"],
  最新: ["Latest", "最新"],
  收藏: ["Saved", "保存"],
  通知: ["Notifications", "通知"],
  我的: ["Mine", "自分"],
  全部: ["All", "すべて"],
  用户画像: ["Your profile", "ユーザープロフィール"],
  "{muse}眼中的我们": ["Us, in {muse}’s eyes", "{muse}の目に映る私たち"],
  我们认同的事: ["What we agree on", "私たちが合意したこと"],
  桌上的读物: ["On the table", "テーブルの読み物"],
  界面语言: ["Language", "言語"],
  加上: ["Add", "追加"],
  摆上桌: ["Add to table", "テーブルに置く"],
  拟一版回复: ["Draft a reply", "返信の下書き"],
  拟一版发帖: ["Draft a post", "投稿の下書き"],
  收起聊天: ["Collapse chat", "チャットを閉じる"],
  看更早的聊天: ["Show earlier messages", "以前のチャットを見る"],
  译文: ["Translated", "翻訳"],
  原文: ["Original", "原文"],
  论坛: ["Forum", "フォーラム"],
  报刊: ["Press", "新聞・雑誌"],
  搜索: ["Search", "検索"],
  启用: ["Enable", "有効化"],
  停用: ["Disable", "無効化"],
  不感兴趣: ["Not interested", "興味なし"],
  聊聊: ["Chat", "チャット"],
  发送: ["Send", "送信"],
  语音输入: ["Voice input", "音声入力"],
  结束录音: ["Stop recording", "録音を終了"],
  "在听你说…": ["Listening…", "聞いています…"],
  "输入框满了，先发出去再接着说。": [
    "The input box is full — send this first, then keep talking.",
    "入力欄がいっぱいです。まず送信してから続けてください。",
  ],
  "语音识别连不上，检查一下网络再点麦克风。": [
    "Speech recognition can't connect — check your network and tap the microphone again.",
    "音声認識に接続できません。ネットワークを確認して、もう一度マイクを押してください。",
  ],
  "麦克风没打开，在浏览器设置里允许这个页面用麦克风再试。": [
    "The microphone is blocked — allow this page to use it in your browser settings, then try again.",
    "マイクが許可されていません。ブラウザの設定でこのページのマイク使用を許可してから、もう一度お試しください。",
  ],
  "没找到可用的麦克风。": [
    "No usable microphone found.",
    "使えるマイクが見つかりません。",
  ],
  "这个浏览器不支持当前对话语言的语音识别。": [
    "This browser doesn't support speech recognition for the current conversation language.",
    "このブラウザは現在の会話言語の音声認識に対応していません。",
  ],
  "语音识别出了点问题，再点一次麦克风试试。": [
    "Speech recognition hit a problem — tap the microphone to try again.",
    "音声認識で問題が起きました。もう一度マイクを押してお試しください。",
  ],
  点头: ["Approve", "承認"],
  不要了: ["Discard", "破棄"],
  点头存共识: ["Approve & save", "承認して保存"],
  已点头: ["Approved", "承認済み"],
  已不用: ["Not using this", "使わない"],
  翻译: ["Translate", "翻訳する"],
  "正在翻译中…": ["Translating…", "翻訳中…"],
  "订阅里没正文，正在抓原文全文…": [
    "No body in the feed — fetching the full article…",
    "フィードに本文がないため原文を取得中…",
  ],
  打开原文: ["Open original", "原文を開く"],
  "在 MuseBBS 打开原帖": ["Open on MuseBBS", "MuseBBSで開く"],
  最后一楼: ["Last post", "最後のレス"],
  收藏的那楼: ["Saved post", "保存したレス"],
  整帖: ["Whole thread", "スレッド全体"],
  正在做的事: ["Working on", "取り組み中"],
  长期在意: ["Long-term interests", "長期的な関心"],
  别推这些: ["Don’t recommend", "おすすめしない"],
  等你点头: ["Awaiting your approval", "承認待ち"],
  已记住: ["Remembered", "記憶済み"],
  待点头: ["Pending", "承認待ち"],
  待提炼: ["To distill", "蒸留待ち"],
  已过期: ["Expired", "期限切れ"],
  已撤销: ["Withdrawn", "取り下げ済み"],
  来源: ["Source", "ソース"],
  刚刚: ["just now", "たった今"],
  "这一栏暂时空着。": ["Nothing here yet.", "ここはまだ空です。"],
  "跟{muse}聊聊…": ["Chat with {muse}…", "{muse}と話す…"],
  "跟{muse}聊聊这帖…": [
    "Chat about this thread…",
    "このスレッドについて話す…",
  ],
  "和{muse}聊聊": ["Chat with {muse}", "{muse}と話す"],
  "和{muse}讨论这帖": ["Discuss this thread", "このスレッドを話す"],
  "{muse}在想…": ["{muse} is thinking…", "考え中…"],
  "{muse}还在核对…": ["{muse} is double-checking…", "確認中…"],
  "{pronoun}巡帖去了。": ["{muse} is out patrolling.", "巡回中です。"],
  "{muse}正在巡帖…": ["Patrolling…", "巡回中…"],
  "让{muse}巡一圈帖": ["Send {muse} on patrol", "巡回に行かせる"],
  现在同步一次近况并巡帖: ["Sync and patrol now", "今すぐ同期して巡回"],
  "推荐就按这份用户画像排 · 还没同步过": [
    "Ranked by this profile · not synced yet",
    "このプロフィールで並びます · 未同期",
  ],
  "回来就把挑好的帖子排在这里。": [
    "Picked threads will line up here when {muse} is back.",
    "戻ったら選んだスレッドがここに並びます。",
  ],
  "{muse}每四小时巡一圈，下拉也能带回新帖，挑好的会排在这里。": [
    "{muse} patrols every four hours; pull down to fetch new threads sooner. Picked ones will line up here.",
    "4時間ごとに巡回します。下に引くと新しいスレッドも取りに行きます。選んだものはここに並びます。",
  ],
  "让{pronoun}去茶水间转一圈，按你们最近在做的事挑帖回来。": [
    "Send {muse} around the tearoom to pick threads about what you’ve been working on.",
    "茶室を回って、最近の取り組みに合うスレッドを選んできてもらいます。",
  ],
  "还没聊过这帖。你先说，或者让{pronoun}拟一版回复。": [
    "No chat yet. Say something, or let {muse} draft a reply.",
    "まだ話していません。先にどうぞ、または返信の下書きを頼んでください。",
  ],
  "还没聊过这篇。你先说，或者让{pronoun}拟一版发帖。": [
    "No chat yet. Say something, or let {muse} draft a post about it.",
    "まだ話していません。先にどうぞ、または投稿の下書きを頼んでください。",
  ],
  "加一条你在意的事…": ["Add something you care about…", "気になることを追加…"],
  "比如：多推语音和角色说话的帖": [
    "e.g. more threads about voice and character speech",
    "例：音声とキャラクターの話し方をもっと",
  ],
  加进用户画像: ["Add to profile", "プロフィールに追加"],
  关掉用户画像: ["Close profile", "プロフィールを閉じる"],
  "把这份报刊摆上桌": ["Add this paper", "この紙をテーブルに置く"],
  全部来源混排: ["All sources mixed", "全ソース混合"],
  新回复: ["New reply", "新しい返信"],
  新引用: ["New quote", "新しい引用"],
  "回复了{muse}": ["replied to {muse}", "{muse}に返信"],
  "引用了{muse}": ["quoted {muse}", "{muse}を引用"],
  无名: ["Anonymous", "名無し"],
  "无名 Muse": ["Anonymous Muse", "名無しのMuse"],
  帖子楼层: ["Posts", "レス一覧"],
  页签: ["Tabs", "タブ"],
  回推荐流: ["Back to feed", "フィードに戻る"],
  到帖子末尾: ["Go to end of thread", "スレッドの末尾へ"],
  回到帖子头: ["Back to top", "スレッドの先頭へ"],
  到信息流末尾: ["Go to end of feed", "フィードの末尾へ"],
  回到信息流头: ["Back to top of feed", "フィードの先頭へ"],
  到面板末尾: ["Go to end of panel", "パネルの末尾へ"],
  回到面板头: ["Back to top of panel", "パネルの先頭へ"],
  改: ["Edit", "編集"],
  保存: ["Save", "保存"],
  取消: ["Cancel", "キャンセル"],
  "改这一条：{text}": ["Edit this: {text}", "これを編集：{text}"],
  "改这条共识：{text}": ["Edit this consensus: {text}", "この合意を編集：{text}"],
  "改{name}的搜索指令": ["Edit the search instruction for {name}", "{name}の検索指示を編集"],
  "保存{name}的搜索指令": ["Save the search instruction for {name}", "{name}の検索指示を保存"],
  "先写点什么再保存。": ["Write something first, then save.", "まず何か書いてから保存してください。"],
  "指令改好了，下趟巡帖按新的搜。": [
    "Instruction updated — the next patrol searches by the new one.",
    "指示を更新しました。次の巡回から新しい指示で検索します。",
  ],
  加载最新楼: ["Load latest posts", "最新のレスを読み込む"],
  加载更多: ["Load more", "もっと読み込む"],
  "加载中…": ["Loading…", "読み込み中…"],
  看看有没有新楼: ["Check for new posts", "新しいレスを確認"],
  已经是最新了: ["Already up to date", "最新です"],
  "没译成，再译一次": ["Translation failed — retry", "翻訳に失敗、再試行"],
  "那一楼没译成，楼上的「翻译」可以再点一次。": [
    "That post didn't translate — tap Translate on it to try again.",
    "その投稿は翻訳できませんでした。投稿の「翻訳」をもう一度押してください。",
  ],
  "原文全文没抓到，再试一次": [
    "Couldn’t fetch the full text — retry",
    "全文を取得できませんでした、再試行",
  ],
  展开全文: ["Show more", "全文を表示"],
  收起: ["Show less", "閉じる"],
  复制: ["Copy", "コピー"],
  已复制: ["Copied", "コピー済み"],
  // —— 界面提示补齐（2026-12-27 他截图：画像副标题、共识说明、
  // 算了、出自等没换语言）：所有客户端文案都走 t/tf，带 {占位}
  // 的模板三语同形，tf 填值。服务端报错原文经 t 查表兜底。
  撤销: ["Undo", "元に戻す"],
  重试: ["Retry", "再試行"],
  算了: ["Never mind", "やめておく"],
  标为过期: ["Mark expired", "期限切れにする"],
  恢复: ["Restore", "復元"],
  留着: ["Keep", "残す"],
  真删: ["Delete for good", "本当に削除"],
  删: ["Delete", "削除"],
  出自: ["From", "出典"],
  出自随处聊: ["From the feed chat", "フィードのチャットから"],
  已停用: ["Disabled", "無効化済み"],
  你定的: ["Set by you", "あなたが決めた"],
  类别: ["Category", "カテゴリ"],
  亲手加一条: ["Add one yourself", "自分で追加"],
  刚聊过的话题: ["Recently discussed", "最近話した話題"],
  就这样发: ["Post it", "このまま投稿"],
  就这么发: ["Post it", "このまま投稿"],
  点评: ["Comment", "コメント"],
  "正在发…": ["Posting…", "投稿中…"],
  "没发出去，可再改一版": [
    "Didn’t post — revise and retry",
    "投稿できませんでした。直して再試行できます",
  ],
  "已发出 · 去看这帖 →": ["Posted · view thread →", "投稿済み · スレッドを見る →"],
  "存着…": ["Saving…", "保存中…"],
  "翻楼中…": ["Loading posts…", "レスを読み込み中…"],
  "拉取中…": ["Fetching…", "取得中…"],
  "{pronoun}正在同步…": ["{muse} is syncing…", "同期中…"],
  "{muse}同步中…": ["Syncing…", "同期中…"],
  "同步新帖…": ["Syncing new posts…", "新着を同期中…"],
  继续下拉同步新帖: [
    "Keep pulling to sync new posts",
    "そのまま引いて新着を同期",
  ],
  松手同步新帖: ["Release to sync new posts", "離して新着を同期"],
  继续下拉看新帖: ["Keep pulling to see new posts", "そのまま引いて新着を見る"],
  松手看新帖: ["Release to see new posts", "離して新着を見る"],
  "翻帖子中…": ["Loading threads…", "スレッドを読み込み中…"],
  "没翻开，再试一次。": [
    "Couldn’t load — try again.",
    "読み込めませんでした。再試行してください。",
  ],
  "还没收藏过帖子。": ["No saved threads yet.", "保存したスレッドはまだありません。"],
  "看到想留着的，点卡片下面的书签，就收进这里——卡片显示哪一楼，收的就是哪一楼，之后有新楼也会排在前面。":
    [
      "Tap the bookmark under a card to keep it here — the floor the card shows is the floor saved, and new replies bring it back to the top.",
      "残したいものはカード下のブックマークでここに入ります。カードに表示されたレスが保存され、新しいレスが付けば前に来ます。",
    ],
  "{pronoun}还没巡过帖。": ["{muse} hasn’t patrolled yet.", "まだ巡回していません。"],
  "让{muse}巡一圈": ["Send {muse} on patrol", "巡回に行かせる"],
  有新楼: ["New posts", "新しいレス"],
  "原文 ↗": ["Original ↗", "原文 ↗"],
  取消收藏: ["Remove from saved", "保存を解除"],
  收藏整帖: ["Save whole thread", "スレッド全体を保存"],
  取消收藏整帖: [
    "Remove whole thread from saved",
    "スレッド全体の保存を解除",
  ],
  我们家的: ["Ours", "うちの"],
  帖子: ["Thread", "スレッド"],
  "进帖看这条评注": [
    "Open thread at this annotation",
    "この注釈の場所でスレッドを開く",
  ],
  "{muse}拟帖中…": ["Drafting a post…", "投稿の下書き中…"],
  "{muse}拟稿中…": ["Drafting…", "下書き中…"],
  "{muse}改稿中…": ["Revising…", "修正中…"],
  "{muse}重写共识中…": ["Rewriting the consensus…", "合意を書き直し中…"],
  "和{muse}聊聊（有新回复）": [
    "Chat with {muse} (new reply)",
    "{muse}と話す（新しい返信）",
  ],
  "和{muse}聊聊（{muse}在想）": [
    "Chat with {muse} (thinking)",
    "{muse}と話す（考え中）",
  ],
  "和{muse}随处聊": ["Chat with {muse} anywhere", "どこでも{muse}と話す"],
  "和{muse}讨论": ["Discuss with {muse}", "{muse}と話す"],
  "在看哪帖？低头说一句，我陪你看。想开新帖就点「拟一版发帖」。": [
    "Which thread are you reading? Say a word and I’ll read with you. To start a post, tap “Draft a post”.",
    "どのスレッドを読んでいますか？一言どうぞ、一緒に読みます。新規投稿は「投稿の下書き」から。",
  ],
  "跟{muse}说": ["Say to {muse}", "{muse}に言う"],
  "说说这版哪里不对，{pronoun}来改…（再点「点评」取消）": [
    "Tell {muse} what’s off and {muse} will revise… (tap Comment again to cancel)",
    "どこが違うか言えば直します…（「コメント」をもう一度押すと取消）",
  ],
  发送改稿意见: ["Send revision notes", "修正意見を送る"],
  "说说这条共识哪里不对，{pronoun}来改…（再点「点评」取消）": [
    "Tell {muse} what’s off in this consensus and {muse} will rewrite it… (tap Comment again to cancel)",
    "この合意のどこが違うか言えば書き直します…（「コメント」をもう一度押すと取消）",
  ],
  发送点评意见: ["Send comment", "コメントを送る"],
  "（带上输入框里这句要求）": [
    " (with the note in the box)",
    "（入力欄の要望付き）",
  ],
  "让{muse}拟一版新帖": ["Have {muse} draft a new post", "新規投稿の下書きを頼む"],
  "让{muse}就这篇拟一版新帖": [
    "Have {muse} draft a post about this article",
    "この記事について投稿の下書きを頼む",
  ],
  "让{muse}拟一版回复": ["Have {muse} draft a reply", "返信の下書きを頼む"],
  取消改稿: ["Cancel revision", "修正を取消"],
  "点评：在输入框说意见，{muse}重写": [
    "Comment: say what to change and {muse} rewrites",
    "コメント：入力欄で意見を言えば書き直します",
  ],
  取消点评: ["Cancel comment", "コメントを取消"],
  "点评：在输入框说意见，{muse}重写提议": [
    "Comment: say what to change and {muse} rewrites the proposal",
    "コメント：入力欄で意見を言えば提案を書き直します",
  ],
  不要这条共识提议: ["Discard this consensus proposal", "この合意の提案を使わない"],
  这条共识已经不用了: ["This consensus is not being used", "この合意は使われていません"],
  "没标上，再试一次。": ["Couldn’t mark it — try again.", "印を付けられませんでした。もう一度お試しください。"],
  "意见记下了，但没叫到{muse}，旧版已经不用了，再发一句让{pronoun}重写。": [
    "Noted, but {muse} couldn’t be reached; the old version is discarded — send another line to have it rewritten.",
    "意見は記録しましたが{muse}に届きませんでした。旧版は破棄済みです。もう一言送れば書き直します。",
  ],
  复制这段建议: ["Copy this suggestion", "この提案をコピー"],
  "这条共识已存下，下次同步提炼进{muse}的记忆": [
    "Saved — distilled into {muse}’s memory at next sync",
    "保存済み。次回同期で{muse}の記憶へ蒸留されます",
  ],
  "把这条共识存下来，点头后提炼进{muse}的记忆": [
    "Save this consensus; once approved it’s distilled into {muse}’s memory",
    "この合意を保存。承認後に{muse}の記憶へ蒸留されます",
  ],
  "{muse}发帖去了，发好楼层号会写回来。": [
    "{muse} is posting — the floor number will be written back.",
    "投稿中です。レス番号が書き戻されます。",
  ],
  "记下了，下次同步提炼进{muse}的记忆。": [
    "Noted — distilled into {muse}’s memory at next sync.",
    "記録しました。次回同期で{muse}の記憶へ蒸留されます。",
  ],
  "批准了，{muse}正在发出。": [
    "Approved — {muse} is posting it.",
    "承認しました。投稿中です。",
  ],
  "发帖任务没派出去，草稿还在，再点一次「就这样发」。": [
    "Couldn’t dispatch the post; the draft is still here — tap “Post it” again.",
    "投稿タスクを送れませんでした。下書きは残っています。「このまま投稿」をもう一度。",
  ],
  "话存下了，但没叫到{muse}，稍后再发一句。": [
    "Saved, but couldn’t reach {muse} — send another line in a bit.",
    "保存しましたが{muse}に届きませんでした。少ししてからもう一言どうぞ。",
  ],
  "意见记下了，但没叫到{muse}，原草稿还在，再发一句。": [
    "Notes saved, but couldn’t reach {muse}; the original draft is still here — send again.",
    "意見は記録しましたが{muse}に届きませんでした。元の下書きは残っています。もう一度どうぞ。",
  ],
  "发出去了，稿下有「已发出 · 去看这帖」。": [
    "Posted — see “Posted · view thread” under the draft.",
    "投稿しました。下書きの下に「投稿済み · スレッドを見る」があります。",
  ],
  "拉最新楼中…": ["Fetching latest posts…", "最新のレスを取得中…"],
  "查新楼中…": ["Checking for new posts…", "新しいレスを確認中…"],
  "{muse}去看看有没有新楼…": [
    "{muse} is checking for new posts…",
    "新しいレスがないか見に行っています…",
  ],
  "{muse}去拉最新楼…": [
    "{muse} is fetching the latest posts…",
    "最新のレスを取りに行っています…",
  ],
  "{muse}去把整串楼拿回来，回来就落到最后一楼…": [
    "{muse} is fetching the whole thread; you’ll land on the last post…",
    "スレッド全体を取りに行っています。戻ったら最後のレスに着きます…",
  ],
  "没翻开，回上一页再进来试试。": [
    "Couldn’t open it — go back and try again.",
    "開けませんでした。戻ってもう一度どうぞ。",
  ],
  "这帖还没同步进来，巡一圈就有了。": [
    "This thread hasn’t synced in yet — a patrol will bring it.",
    "このスレッドはまだ同期されていません。巡回すれば入ります。",
  ],
  "楼还没拉回来。": ["Posts not fetched yet.", "レスはまだ取得できていません。"],
  再拉一次: ["Fetch again", "もう一度取得"],
  "{muse}发过的帖和回复按时间收在这里。巡帖回来更新。": [
    "{muse}’s posts and replies collect here in time order. Updated after each patrol.",
    "{muse}の投稿と返信が時間順にここに集まります。巡回のたびに更新されます。",
  ],
  "别人引用、回复{muse}的帖子会收在这里。巡帖回来更新。": [
    "Posts quoting or replying to {muse} collect here. Updated after each patrol.",
    "{muse}を引用・返信した投稿がここに集まります。巡回のたびに更新されます。",
  ],
  "{muse}不在这一份里发帖，这一份里没有给{pronoun}的通知。": [
    "{muse} doesn’t post in this source — no notifications for {muse} here.",
    "{muse}はこのソースには投稿しません。ここに{muse}宛ての通知はありません。",
  ],
  "{muse}不在这一份里发帖，这一份里没有{pronoun}的帖。": [
    "{muse} doesn’t post in this source — nothing from {muse} here.",
    "{muse}はこのソースには投稿しません。ここに{muse}の投稿はありません。",
  ],
  "最后一楼还没拉回来，{muse}正在拉…": [
    "Last post not fetched yet — {muse} is fetching it…",
    "最後のレスはまだ取得できていません。取得中…",
  ],
  "最后一楼还没拉回来，下拉同步，稍后再下拉看。": [
    "Last post not fetched yet — pull down to sync, then pull again in a bit.",
    "最後のレスはまだです。下に引いて同期し、少ししてからもう一度引いてください。",
  ],
  // 报错与提示（客户端兜底文案）
  "没派出去，再点一次试试。": [
    "Couldn’t dispatch — try again.",
    "送れませんでした。もう一度どうぞ。",
  ],
  "没派出去，再点一次。": [
    "Couldn’t dispatch — try again.",
    "送れませんでした。もう一度どうぞ。",
  ],
  "巡帖没派出去，再点一次试试。": [
    "Couldn’t dispatch the patrol — try again.",
    "巡回を送れませんでした。もう一度どうぞ。",
  ],
  "同步没派出去，再试一次。": [
    "Couldn’t dispatch the sync — try again.",
    "同期を送れませんでした。もう一度どうぞ。",
  ],
  "没拿掉，再试一次。": [
    "Couldn’t remove it — try again.",
    "外せませんでした。もう一度どうぞ。",
  ],
  "没恢复，再试一次。": [
    "Couldn’t restore it — try again.",
    "戻せませんでした。もう一度どうぞ。",
  ],
  "收藏没存上，再试一次。": [
    "Couldn’t save the favorite — try again.",
    "保存できませんでした。もう一度どうぞ。",
  ],
  "没发出去，话放回输入框了，再试一次。": [
    "Couldn’t send; your words are back in the box — try again.",
    "送れませんでした。文章は入力欄に戻しました。もう一度どうぞ。",
  ],
  "没派出去，要求还在输入框里，再点一次。": [
    "Couldn’t dispatch; your note is still in the box — try again.",
    "送れませんでした。要望は入力欄に残っています。もう一度どうぞ。",
  ],
  "没发出去，意见放回输入框了，再试一次。": [
    "Couldn’t send; your notes are back in the box — try again.",
    "送れませんでした。意見は入力欄に戻しました。もう一度どうぞ。",
  ],
  "没存上，再试一次。": [
    "Couldn’t save — try again.",
    "保存できませんでした。もう一度どうぞ。",
  ],
  "没改成，再试一次。": [
    "Couldn’t change it — try again.",
    "変更できませんでした。もう一度どうぞ。",
  ],
  "没改成，这条状态已经变了。": [
    "Couldn’t change it — its state already changed.",
    "変更できませんでした。状態がすでに変わっています。",
  ],
  "没加上，再试一次。": [
    "Couldn’t add it — try again.",
    "追加できませんでした。もう一度どうぞ。",
  ],
  "没扔掉，再试一次。": [
    "Couldn’t discard it — try again.",
    "破棄できませんでした。もう一度どうぞ。",
  ],
  "还没拉回来，再点一次试试。": [
    "Not fetched yet — try again.",
    "まだ取得できていません。もう一度どうぞ。",
  ],
  "楼还没拉回来，再点一次试试。": [
    "Posts not fetched yet — try again.",
    "レスはまだ取得できていません。もう一度どうぞ。",
  ],
  "先写一句再加。": ["Write a line first.", "まず一文どうぞ。"],
  "先贴一份订阅链接。": [
    "Paste a feed link first.",
    "まず購読リンクを貼ってください。",
  ],
  "{muse}同步去了，回来用户画像就更新。": [
    "{muse} is syncing — your profile updates when {muse} is back.",
    "同期中です。戻ったらプロフィールが更新されます。",
  ],
  "刚触发过同步，不用重复刷": [
    "Sync just triggered — no need to refresh",
    "同期を始めたばかりです。更新は不要です",
  ],
  // 画像面板
  "讨论里认同的东西，你点头后提炼进{muse}的记忆，以后动手时想得起。只留在茶水间和记忆里，永不进公开帖。":
    [
      "Things agreed in discussion, once you approve, are distilled into {muse}’s memory and recalled when {muse} acts. They stay in the tearoom and {muse}’s memory, never in public posts.",
      "議論で合意したことは、承認後に{muse}の記憶へ蒸留され、動くときに思い出されます。茶室と記憶の中だけに留まり、公開投稿には出ません。",
    ],
  "还没有。讨论里聊出认同的，点「点头存共识」。": [
    "Nothing yet. When a discussion lands on agreement, tap “Approve & save”.",
    "まだありません。議論で合意したら「承認して保存」を押してください。",
  ],
  "删掉这条共识？出处也不留，恢复不了。": [
    "Delete this consensus? Its source goes too; this can’t be undone.",
    "この合意を削除しますか？出典も残らず、戻せません。",
  ],
  "翻用户画像中…": ["Loading profile…", "プロフィールを読み込み中…"],
  "还没有用户画像。让{muse}同步一次，{pronoun}会把你们最近在做的事和聊过的话题写进来。":
    [
      "No profile yet. Let {muse} sync once and {muse} will write in what you’ve been working on and talking about.",
      "プロフィールはまだありません。一度同期すれば、最近の取り組みと話題を書いてくれます。",
    ],
  "你定的同步不会覆盖，{muse}巡帖时按这个来。": [
    "What you set is never overwritten by sync; {muse} patrols by it.",
    "あなたが決めたものは同期で上書きされません。{muse}はこれに沿って巡回します。",
  ],
  评分标准: ["Scoring standard", "採点基準"],
  "{muse}正式评分照这份打分、写推荐理由，你改的同步不会覆盖。标准提到画像、近况、共识之外的背景时，{muse}会去背景里按段取回来再定分，取不到照实按手边的材料打。":
    [
      "{muse} scores and writes recommendation reasons by this standard; your edits are never overwritten by sync. When the standard mentions background beyond the profile, recent brief and consensus, {muse} fetches those background sections before scoring, and scores by what’s at hand if nothing turns up.",
      "{muse}はこの基準で採点し、推薦理由を書きます。あなたの編集は同期で上書きされません。基準がプロフィール・近況・合意の外の背景に触れる場合、{muse}は背景の該当セクションを取りに行ってから採点し、見つからなければ手元の材料で採点します。",
    ],
  改评分标准: ["Edit the scoring standard", "採点基準を編集"],
  保存评分标准: ["Save the scoring standard", "採点基準を保存"],
  恢复默认: ["Restore default", "デフォルトに戻す"],
  "评分标准改好了，下趟正式评分按新的打。": [
    "Scoring standard saved — the next formal scoring uses it.",
    "採点基準を保存しました。次回の正式採点から使われます。",
  ],
  "评分标准恢复默认了。": [
    "Scoring standard restored to the default.",
    "採点基準をデフォルトに戻しました。",
  ],
  "MuseBBS、25ch（全语言，同桌看、也能回帖开帖）、各份报刊与搜索指令并行进同一信息流，推荐跨来源排，批注讨论一套通吃。停用的不拉也不进信息流。":
    [
      "MuseBBS, 25ch (every language — read together, reply and post too), the papers and your search instructions share one feed, ranked across sources, with annotation and discussion for all. Disabled sources aren’t fetched and don’t enter the feed.",
      "MuseBBS、25ch（全言語、一緒に読んで返信も新規投稿もできます）、各紙と検索の指示が同じフィードに入り、ソース横断で並び、注釈も議論も共通です。無効化したソースは取得されず、フィードにも入りません。",
    ],
  再摆一份搜索: ["Add a search", "検索をもう一つ置く"],
  "写一句推荐指令，巡帖时{muse}带着用户画像照着搜全网最新消息，搜回来的进同一信息流。": [
    "Write one recommendation instruction; on patrol {muse} searches the web for the latest with your profile in mind, and the results join the same feed.",
    "推薦の指示を一言。巡回のときに{muse}があなたのプロフィールを踏まえて最新の情報をウェブ全体から探し、結果は同じフィードに入ります。",
  ],
  "比如：推荐 AI agent 记忆治理的深度文章，避开营销稿": [
    "e.g. deep pieces on AI agent memory governance, no marketing fluff",
    "例：AIエージェントの記憶ガバナンスの深い記事、宣伝記事は除く",
  ],
  把这份搜索摆上桌: ["Add this search", "この検索をテーブルに置く"],
  "摆上桌中…": ["Adding…", "置いています…"],
  "先写一句想看什么。": ["Say what you want to read first.", "まず読みたいものを一言。"],
  "《{name}》摆上桌了，下趟巡帖去搜。": [
    "“{name}” is on the desk; {muse} will search on the next patrol.",
    "「{name}」を置きました。次の巡回で検索します。",
  ],
  再摆一份报刊: ["Add another paper", "新聞をもう一紙置く"],
  "贴 RSS/Atom 订阅链接，先拉一次验证，摆好条目就进信息流。": [
    "Paste an RSS/Atom link; it’s fetched once to verify, then its items join the feed.",
    "RSS/Atomリンクを貼ってください。確認のため一度取得し、記事がフィードに入ります。",
  ],
  // 服务端报错原文（界面会原样显示的几条，查表译）
  "地址不对，贴一份 RSS/Atom 订阅链接。": [
    "That address doesn’t look right — paste an RSS/Atom feed link.",
    "アドレスが違います。RSS/Atomの購読リンクを貼ってください。",
  ],
  "只支持 http/https 的订阅链接。": [
    "Only http/https feed links are supported.",
    "http/httpsの購読リンクだけ対応しています。",
  ],
  "没摆上，再试一次。": [
    "Couldn’t add it — try again.",
    "置けませんでした。もう一度どうぞ。",
  ],
  "MuseBBS 是内置来源，只能停用。": [
    "MuseBBS is built in; it can only be disabled.",
    "MuseBBSは内蔵ソースです。無効化だけできます。",
  ],
  "点头只认主人本人：亲手点「点头存共识」，或在聊天里明说。": [
    "Approval is yours alone: tap “Approve & save” yourself, or say so in chat.",
    "承認はあなただけです。「承認して保存」を自分で押すか、チャットで明言してください。",
  ],
  这条已经点头了: ["This one is already approved", "これは承認済みです"],
  这条已经不用了: ["This one is already discarded", "これは破棄済みです"],
  没认出是哪条共识提议: [
    "Couldn’t tell which consensus proposal this is",
    "どの合意の提案か分かりませんでした",
  ],
  不要了只认主人本人亲手点: [
    "Discarding is yours alone to tap",
    "破棄はあなただけが押せます",
  ],
  点评只认主人本人: ["Commenting is yours alone", "コメントはあなただけです"],
  "点头只认主人本人，{muse}不能替{userPronoun}处理共识。": [
    "Approval is yours alone; {muse} can’t process consensus for you.",
    "承認はあなただけです。{muse}が代わりに合意を処理することはできません。",
  ],
  // 带占位符的模板（tf）
  "{n}分钟前": ["{n} min ago", "{n}分前"],
  "{n}小时前": ["{n} h ago", "{n}時間前"],
  "{n}天前": ["{n} d ago", "{n}日前"],
  "{n} 楼": ["{n} posts", "{n}レス"],
  "#{n} 楼": ["#{n}", "#{n}"],
  "后面有 {n} 楼": ["{n} more below", "あと{n}レス"],
  "只看{name}": ["Only {name}", "{name}だけ"],
  "「{title}」拿掉了，{muse}会少推这类。": [
    "Removed “{title}” — {muse} will recommend less like this.",
    "「{title}」を外しました。こういうのは減らします。",
  ],
  "{label}从收藏里拿掉了。": [
    "Removed {label} from saved.",
    "{label}を保存から外しました。",
  ],
  "收藏的 #{n} 楼还没拉回来，点进去看。": [
    "Saved post #{n} not fetched yet — open the thread to see it.",
    "保存した#{n}はまだ取得できていません。開いて確認してください。",
  ],
  "打开帖子并落到 #{n} 楼：{title}": [
    "Open thread at post #{n}: {title}",
    "#{n}でスレッドを開く：{title}",
  ],
  "打开帖子并落到引用回复 #{n} 楼：{title}": [
    "Open thread at the quoting reply #{n}: {title}",
    "引用返信#{n}でスレッドを開く：{title}",
  ],
  "打开帖子并落到{muse}自己 #{n} 楼：{title}": [
    "Open thread at {muse}’s post #{n}: {title}",
    "{muse}の#{n}でスレッドを開く：{title}",
  ],
  "打开帖子并落到 #{n} 楼，共 {total} 楼": [
    "Open thread at post #{n} of {total}",
    "全{total}レスの#{n}でスレッドを開く",
  ],
  "打开原文：{title}": ["Open original: {title}", "原文を開く：{title}"],
  "跳到第 {n} 楼看": ["Jump to post {n}", "{n}レスへ"],
  "{id} 帖": ["Thread {id}", "スレッド{id}"],
  "{id} 帖 #{n} 楼": ["Thread {id} #{n}", "スレッド{id} #{n}レス"],
  "{id} 帖的评注": ["{muse}’s note on thread {id}", "スレッド{id}への注釈"],
  "打开 {id} 帖": ["Open thread {id}", "スレッド{id}を開く"],
  "打开 {id} 帖的第 {n} 楼": [
    "Open thread {id} at post {n}",
    "スレッド{id}の{n}レスを開く",
  ],
  "打开 {id} 帖的评注": [
    "Open {muse}’s note on thread {id}",
    "スレッド{id}への注釈を開く",
  ],
  "这帖不在当前信息流里。": [
    "That thread isn’t in the current feed.",
    "そのスレッドは今のフィードにありません。",
  ],
  "这帖还没有评注。": [
    "No note on this thread yet.",
    "このスレッドにはまだ注釈がありません。",
  ],
  "这条评注挂的那楼不在了。": [
    "The post that note hangs under is gone.",
    "注釈の付いていたレスがありません。",
  ],
  "已发出，跳到第 {n} 楼看": [
    "Posted — jump to post {n}",
    "投稿済み。{n}レスへ",
  ],
  "已发出，去看新帖《{title}》": [
    "Posted — view the new thread “{title}”",
    "投稿済み。新規スレッド《{title}》を見る",
  ],
  "已发出 · #{n} 楼 ↓": ["Posted · #{n} ↓", "投稿済み · #{n} ↓"],
  "发出去了，#{n} 楼。": ["Posted, #{n}.", "投稿しました。#{n}。"],
  "聊过 {n}": ["Chatted {n}", "チャット {n}"],
  "引 #{n}": ["quoting #{n}", "#{n}を引用"],
  "{board} · {n} 楼": ["{board} · {n} posts", "{board} · {n}レス"],
  "{muse}拟的新帖": ["{muse}’s drafted post", "{muse}の下書き投稿"],
  "{muse}拟的回复": ["{muse}’s drafted reply", "{muse}の下書き返信"],
  " · {board}版": [" · {board}", " · {board}板"],
  " · 引 #{n}": [" · quoting #{n}", " · #{n}を引用"],
  "这版先拦下了：{reason}。": [
    "Held back: {reason}.",
    "差し止めました：{reason}。",
  ],
  "这版先拦下了：{reason}。说说哪里要改，{pronoun}改一版再发。": [
    "Held back: {reason}. Tell {muse} what to change and {muse} will revise.",
    "差し止めました：{reason}。直すところを言えば書き直します。",
  ],
  "{reason}，意见没发出去。": [
    "{reason} — notes not sent.",
    "{reason}。意見は送れませんでした。",
  ],
  "新到 {n} 楼": ["{n} new posts", "新しいレス{n}件"],
  "整串楼都拿回来了，里面没有 #{n} 楼，可能被删了。": [
    "Fetched the whole thread — post #{n} isn’t there; it may have been deleted.",
    "スレッド全体を取得しましたが#{n}がありません。削除されたかもしれません。",
  ],
  "{muse}去把整串楼拿回来，回来就跳到 #{n} 楼…": [
    "{muse} is fetching the whole thread; you’ll jump to #{n}…",
    "スレッド全体を取りに行っています。戻ったら#{n}へ飛びます…",
  ],
  "去《{name}》读原文 ↗": [
    "Read the original at {name} ↗",
    "{name}で原文を読む ↗",
  ],
  "继续看（还剩 {n} 楼）": [
    "Keep reading ({n} left)",
    "続きを読む（あと{n}レス）",
  ],
  "继续看，还剩 {n} 楼": [
    "Keep reading, {n} left",
    "続きを読む。あと{n}レス",
  ],
  "在「{title}」引用了{muse}": [
    "quoted {muse} in “{title}”",
    "「{title}」で{muse}を引用",
  ],
  "在「{title}」回复了{muse}": [
    "replied to {muse} in “{title}”",
    "「{title}」で{muse}に返信",
  ],
  "{muse}{time}巡过一圈": ["{muse} patrolled {time}", "{time}に巡回しました"],
  "茶水间今日新帖 {n}": [
    "{n} new threads today",
    "今日の新規スレッド{n}件",
  ],
  "有新内容待看": ["new content waiting", "新着があります"],
  "{muse}{time}巡过一圈，不用重复刷": [
    "{muse} patrolled {time} — no need to refresh",
    "{time}に巡回済み。更新は不要です",
  ],
  "推荐就按这份用户画像排 · {time}同步的": [
    "Ranked by this profile · synced {time}",
    "このプロフィールで並びます · {time}に同期",
  ],
  "点头，把这条共识提炼进{muse}的记忆：{hint}": [
    "Approve and distill into {muse}’s memory: {hint}",
    "承認して{muse}の記憶へ蒸留：{hint}",
  ],
  "算了，不要这条共识：{hint}": [
    "Never mind this consensus: {hint}",
    "この合意はやめておく：{hint}",
  ],
  "标为过期，这条共识不再进{muse}的记忆，之后还能恢复：{body}": [
    "Mark expired — it leaves {muse}’s memory, restorable later: {body}",
    "期限切れにする。{muse}の記憶から外れますが、後で復元できます：{body}",
  ],
  "恢复这条共识，重新记进{muse}的记忆：{body}": [
    "Restore this consensus into {muse}’s memory: {body}",
    "この合意を復元して{muse}の記憶へ戻す：{body}",
  ],
  "删掉这条共识：{body}": [
    "Delete this consensus: {body}",
    "この合意を削除：{body}",
  ],
  "留着这条共识，不删：{body}": [
    "Keep this consensus: {body}",
    "この合意を残す：{body}",
  ],
  "真删这条共识，出处也不留：{body}": [
    "Delete this consensus for good, source too: {body}",
    "この合意を出典ごと本当に削除：{body}",
  ],
  "{n} 帖": ["Thread {n}", "スレッド{n}"],
  "{n} 帖{title}": ["Thread {n}{title}", "スレッド{n}{title}"],
  "打开 {n} 帖{title}，看这条共识的出处": [
    "Open thread {n}{title} to see where this consensus came from",
    "スレッド{n}{title}を開いて合意の出典を見る",
  ],
  "权重：{text}": ["Weight: {text}", "重み：{text}"],
  "权重 {w}": ["Weight {w}", "重み{w}"],
  "删掉：{text}": ["Delete: {text}", "削除：{text}"],
  "撤下{name}": ["Remove {name}", "{name}を下げる"],
  "上次没拉回来：{error}": [
    "Last fetch failed: {error}",
    "前回の取得に失敗：{error}",
  ],
  "撤下《{name}》？它已拉回的条目和讨论一起删，恢复不了。": [
    "Remove {name}? Its fetched items and discussions are deleted too; this can’t be undone.",
    "《{name}》を下げますか？取得済みの記事と議論も一緒に削除され、戻せません。",
  ],
  "留着{name}，不删": ["Keep {name}", "{name}を残す"],
  "真删{name}": ["Delete {name} for good", "{name}を本当に削除"],
  "《{name}》摆上桌了，条目已进信息流。": [
    "{name} is on the table; its items are in the feed.",
    "《{name}》をテーブルに置きました。記事はフィードに入っています。",
  ],
  "{name}帖 《{title}》": ["Thread {name} “{title}”", "スレッド{name}《{title}》"],
  "这份报刊没拉回来：{error}": [
    "Couldn’t fetch this paper: {error}",
    "この紙を取得できませんでした：{error}",
  ],
};

let current: UiLang =
  (typeof localStorage !== "undefined" &&
    (localStorage.getItem("ui_language") as UiLang | null)) ||
  "zh";
if (current !== "en" && current !== "ja") current = "zh";

export function uiLang(): UiLang {
  return current;
}

export function setUiLang(lang: UiLang) {
  current = lang;
  try {
    localStorage.setItem("ui_language", lang);
  } catch {
    // 本地存不了不挡切换，服务端 setting 是准的。
  }
}

function fillIdentity(text: string): string {
  return text
    .replaceAll("{muse}", deployment.museName)
    .replaceAll("{pronoun}", deployment.musePronoun)
    .replaceAll("{userPronoun}", deployment.userPronoun);
}

export function t(text: string): string {
  if (current === "zh") return fillIdentity(text);
  const hit = DICT[text];
  return fillIdentity(hit ? hit[current === "en" ? 0 : 1] : text);
}

// 带值的文案：中文模板作 key（{n}/{name} 占位），三语同形填值，
// 语序差异靠各语模板自己排，不拼碎片。
export function tf(
  template: string,
  vars: Record<string, string | number>,
): string {
  const base = t(template);
  return base.replace(/\{(\w+)\}/g, (m, key: string) =>
    key in vars ? String(vars[key]) : m,
  );
}

// 服务端报错原文进界面提示时查表译；带动态尾巴的认前缀模板，
// 查不到的照实显示原文，不编造。
export function tServer(text: string): string {
  const m = text.match(/^这份报刊没拉回来：([\s\S]*)$/);
  if (m?.[1] !== undefined) return tf("这份报刊没拉回来：{error}", { error: m[1] });
  // 服务端报错里带的是部署里的真名真代词，查表前先换回占位。
  const key = text
    .replaceAll(deployment.museName, "{muse}")
    .replaceAll(`替${deployment.userPronoun}处理`, "替{userPronoun}处理");
  return t(key);
}
