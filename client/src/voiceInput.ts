// 语音输入：浏览器自带语音识别（Web Speech API）切段转写，
// 与角色聊天空间同一套做法。点麦克风开始、再点结束；识别器
// 一句话一段地给 final 结果，每段立刻落进聊天输入框（和
// 打字同一份草稿，可改、随走随存），interim 只作输入框
// 占位预览，不进草稿。发送仍由用户点发送钮——这边每发
// 一句就派一轮任务，切段自动发会把一句话拆成多轮。
// iOS Safari 的识别器说一句就停，靠 onend 自动重启续上，
// 直到用户点结束；重启时重新取识别语言（对话切到英文/
// 日语时跟着切，见 App.tsx ChatComposer）。识别在浏览器
// 厂商的云端做（苹果/谷歌），空间自己没有转写通道——
// 2026-12-28 用户知情定用浏览器自带的（见 DATA-PLAN）。
//
// active 与 recording 分开：recording 是按钮的样子（点了
// 结束立刻熄），active 是识别会话还活着（含点结束后的尾段
// 转写送达）。尾段照常落进输入框，不因点了结束就丢。
//
// 音频会话协调（同角色聊天空间）：iOS 上麦克风一开，系统就把
// 会话切到通话模式（playAndRecord），录音结束后还粘着不
// 放，之后的朗读/系统声音会被压到听筒甚至没声（2026-12-28
// 角色聊天空间真机实测）。修法是把意图说在前面（WebKit
// bug 218012 的既定解法）：开始识别之前先把
// navigator.audioSession.type 设为 "play-and-record"，识别
// 彻底结束（尾段送达后）设回 "playback"。识别一句一停的
// 自动重启不反复切换会话类型，整段录音只在开始和结束各
// 声明一次。本空间暂无朗读，照样声明，免得会话粘在通话
// 模式压住别的声音，以后加朗读也不用改这条路。浏览器不
// 支持 Audio Session API 时什么都不做。

type AudioSessionLike = { type: string };

function applyAudioSessionType(type: "playback" | "play-and-record") {
  if (typeof navigator === "undefined") return;
  const session = (navigator as { audioSession?: AudioSessionLike }).audioSession;
  if (!session || typeof session.type !== "string" || session.type === type) return;
  try {
    session.type = type;
  } catch {
    // 宿主不许改就保持原样。
  }
}

type RecognitionResultItem = {
  isFinal: boolean;
  0: { transcript: string };
};

type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<RecognitionResultItem>;
};

type RecognitionErrorEvent = { error: string };

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function voiceInputSupported(): boolean {
  return recognitionCtor() !== null;
}

/** 出了什么问题，文案由界面按界面语言给（i18n）。 */
export type VoiceInputError =
  | "network"
  | "not-allowed"
  | "audio-capture"
  | "language-not-supported"
  | "generic";

export type VoiceInputState = {
  /** 按钮的样子：用户点了开始还没点结束。 */
  recording: boolean;
  /** 识别会话还活着（含点结束后的尾段送达）。 */
  active: boolean;
  /** 正在识别的半句，只作占位预览。 */
  interim: string;
  /** 出了问题写给用户看；下次点开始时清掉。 */
  error: VoiceInputError | null;
};

const IDLE: VoiceInputState = { recording: false, active: false, interim: "", error: null };

/** 点结束后台识别器迟迟不收尾时，强制放行，不无限顶住。 */
const STOP_FLUSH_TIMEOUT = 2_500;
/** 识别器一句一停，重启前留一口气，免得 start 撞上未收尾的会话。 */
const RESTART_DELAY = 150;
/** 连不上识别服务的错误连着来几次就停下来告诉用户，不空转。 */
const NETWORK_ERROR_LIMIT = 3;

export class VoiceInput {
  private state: VoiceInputState = IDLE;
  private want = false;
  private recognition: Recognition | null = null;
  private generation = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private networkErrors = 0;
  private disposed = false;

  constructor(
    private opts: {
      /** 转好的一段文字。 */
      onSegment: (text: string) => void;
      /** 每次（重）启动识别时取语言，对话语言变了下一段就跟上。 */
      lang: () => string;
      onChange: (state: VoiceInputState) => void;
    },
  ) {}

  toggle() {
    if (this.want) this.stop();
    else this.start();
  }

  private start() {
    if (!recognitionCtor()) return;
    this.disposed = false;
    this.want = true;
    this.networkErrors = 0;
    // 先声明音频会话再开麦克风：顺序反了，系统切会话的那
    // 一下会把朗读通道切走（见文件头）。
    applyAudioSessionType("play-and-record");
    this.set({ recording: true, active: true, interim: "", error: null });
    this.launch();
  }

  /** 点结束，或输入被停用（等回复）/面板收起时由界面叫停；
   *  没在录时是空转。尾段转写照常送达。 */
  stop() {
    if (!this.want && !this.state.active) return;
    this.want = false;
    this.clearRestart();
    this.set({ ...this.state, recording: false, interim: "" });
    // stop() 后尾段转写还会送达，onend 到了才放行 active；
    // 识别器不收尾就超时强制放行。
    try {
      this.recognition?.stop();
    } catch {
      /* 已经停了 */
    }
    this.clearFlush();
    this.flushTimer = setTimeout(() => this.finish(), STOP_FLUSH_TIMEOUT);
  }

  dispose() {
    this.disposed = true;
    this.want = false;
    this.clearRestart();
    this.clearFlush();
    try {
      this.recognition?.abort();
    } catch {
      /* 已经停了 */
    }
    this.recognition = null;
    // 组件卸载时识别也停了，会话切回播放，别把声音留在
    // 通话模式里。
    applyAudioSessionType("playback");
  }

  private launch() {
    const Ctor = recognitionCtor();
    if (!Ctor || !this.want || this.disposed) return;
    const generation = ++this.generation;
    const recognition = new Ctor();
    this.recognition = recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = this.opts.lang();
    recognition.onresult = (event) => {
      if (generation !== this.generation) return;
      this.networkErrors = 0;
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result) continue;
        const text = result[0].transcript.trim();
        if (!text) continue;
        if (result.isFinal) this.opts.onSegment(text);
        else interim = interim ? `${interim} ${text}` : text;
      }
      if (this.want) this.set({ ...this.state, interim });
    };
    recognition.onerror = (event) => {
      if (generation !== this.generation) return;
      this.onError(event.error);
    };
    recognition.onend = () => {
      if (generation !== this.generation) return;
      this.recognition = null;
      if (this.want && !this.disposed) {
        // 一句说完识别器自己停了：续上，接着听下一段。
        this.set({ ...this.state, interim: "" });
        this.clearRestart();
        this.restartTimer = setTimeout(() => this.launch(), RESTART_DELAY);
      } else {
        this.finish();
      }
    };
    try {
      recognition.start();
    } catch {
      // 上一会话还没收尾就 start 会抛：等一口气再续。
      this.clearRestart();
      this.restartTimer = setTimeout(() => {
        if (this.want && !this.disposed) this.launch();
      }, RESTART_DELAY * 2);
    }
  }

  private onError(error: string) {
    // 没说话、被主动停掉：onend 会续上或收尾，不打扰用户。
    if (error === "no-speech" || error === "aborted") return;
    if (error === "network") {
      this.networkErrors += 1;
      if (this.networkErrors < NETWORK_ERROR_LIMIT) return;
      this.fail("network");
      return;
    }
    if (error === "not-allowed" || error === "service-not-allowed") {
      this.fail("not-allowed");
      return;
    }
    if (error === "audio-capture") {
      this.fail("audio-capture");
      return;
    }
    if (error === "language-not-supported") {
      this.fail("language-not-supported");
      return;
    }
    this.fail("generic");
  }

  /** 致命错误：停下来，把原因留在输入框上方。onend 随后到，
   *  want 已关，只会走 finish 收尾，不会把 error 冲掉。 */
  private fail(error: VoiceInputError) {
    this.want = false;
    this.clearRestart();
    this.set({ recording: false, active: this.state.active, interim: "", error });
    try {
      this.recognition?.abort();
    } catch {
      /* 已经停了 */
    }
    this.clearFlush();
    this.flushTimer = setTimeout(() => this.finish(), STOP_FLUSH_TIMEOUT);
  }

  private finish() {
    this.clearFlush();
    this.clearRestart();
    this.recognition = null;
    // 识别彻底结束（尾段已送达或超时放行）：会话切回播放。
    applyAudioSessionType("playback");
    if (this.state.active || this.state.recording || this.state.interim) {
      this.set({ ...this.state, recording: false, active: false, interim: "" });
    }
  }

  private set(state: VoiceInputState) {
    this.state = state;
    if (!this.disposed) this.opts.onChange(state);
  }

  private clearRestart() {
    if (this.restartTimer !== null) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  private clearFlush() {
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }
}
