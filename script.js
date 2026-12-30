(() => {
  "use strict";

  // ==========================================
  // CHESS PLAY - CP-006.3: PANTALLA DE RESULTADO
  // ==========================================

  const SUPABASE_URL = "https://kwmrpgizzdarlxcilefd.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_ZA3PnAAcKr0fM-WIFWJisQ_w4LxV1dk";
  const ONLINE_START_MS = 3 * 60 * 1000;

  const $ = id => document.getElementById(id) ||
    Array.from(document.querySelectorAll("[id]")).find(element => element.id.trim() === id) || null;

  let supabaseClient = null;
  let visitorId = null;
  let authReady = null;
  let supabaseReady = null;
  let game = null;
  let mode = "friend";
  let selectedElo = 100;
  let playerColor = "w";
  let selectedSquare = null;
  let botThinking = false;
  let botTimer = null;
  let settingsColor = "random";
  let timeMode = "none";
  let timeMinutes = 3;
  let whiteTime = 0;
  let blackTime = 0;
  let clockInterval = null;
  let soundEnabled = true;
  let soundVolume = 0.5;

  let currentVote = null;
  let voteBusy = false;
  let voteRefreshInterval = null;

  let onlineGameId = null;
  let onlinePlayerColor = null;
  let onlineSubscription = null;
  let matchmakingTimer = null;
  let matchmakingTimeout = null;
  const MATCHMAKING_WAIT_MS = 10000;
  let matchmakingBusy = false;
  let onlineClockInterval = null;

  let onlineClock = {
    whiteMs: ONLINE_START_MS,
    blackMs: ONLINE_START_MS,
    activeColor: "w",
    startedAt: null
  };

  let onlineClockFinishing = false;
  let onlinePresenceInterval = null;
  let onlineDisconnectInterval = null;
  let resultDialog = null;
  let onlineGameEnding = false;
  let onlineResignButton = null;
  let onlinePresenceBusy = false;
  let onlinePresenceEnabled = false;
  let onlineRivalSignal = null;
  let onlineRivalSignalAt = 0;
  let onlineTimeoutAttemptAt = 0;
  let onlineSaving = false;
  let matchmakingGeneration = 0;

  const ONLINE_HEARTBEAT_MS = 5000;
  const ONLINE_DISCONNECT_MS = 90000;

  const pieces = {
    w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
    b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" }
  };

  const pieceValues = {
    p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000
  };

  // Perfiles: conservan los niveles y los motores de CP-002.
  const botProfiles = {
    100: { name: "Bobby", level: "Novato" },
    500: { name: "Patrick", level: "Principiante" },
    1000: { name: "Juan", level: "Intermedio" }
  };

  // ==========================================
  // 1. CARGAR LIBRERÍAS Y AUTENTICACIÓN
  // ==========================================

  function waitForSupabase() {
    return new Promise((resolve, reject) => {
      let attempts = 0;

      const timer = setInterval(() => {
        if (window.supabase &&
            typeof window.supabase.createClient === "function") {
          clearInterval(timer);
          resolve();
          return;
        }

        attempts++;

        if (attempts > 100) {
          clearInterval(timer);
          reject(new Error("No se pudo cargar Supabase."));
        }
      }, 100);
    });
  }

  function loadChessLibrary() {
    return new Promise((resolve, reject) => {
      if (typeof window.Chess === "function") return resolve();

      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/chess.js/0.10.3/chess.min.js";

      script.onload = () => typeof window.Chess === "function"
        ? resolve()
        : reject(new Error("No se pudo iniciar Chess.js."));

      script.onerror = () => reject(new Error("No se pudo cargar Chess.js."));

      document.head.appendChild(script);
    });
  }

  async function initializeAuth() {
    const { data, error } = await supabaseClient.auth.getSession();

    if (error) throw error;

    let session = data.session;

    if (!session) {
      const result = await supabaseClient.auth.signInAnonymously();

      if (result.error) throw result.error;

      session = result.data.session;
    }

    if (!session?.user?.id) throw new Error("Supabase no devolvió una sesión válida.");
    visitorId = session.user.id;
    return visitorId;
  }

  function ensureAuth() {
    if (!authReady) {
      authReady = (async () => {
        if (!supabaseClient && !supabaseReady) supabaseReady = connectSupabase();
        if (supabaseReady) await supabaseReady;
        if (!supabaseClient) throw new Error("Supabase no está disponible.");
        return initializeAuth();
      })().catch(error => {
        authReady = null;
        throw error;
      });
    }
    return authReady;
  }

  async function connectSupabase() {
    try {
      await waitForSupabase();
      if (!supabaseClient) supabaseClient = window.supabase.createClient(
        SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY
      );
    } catch (error) {
      supabaseReady = null;
      throw error;
    }
  }

  function backendError(error) {
    const code = error?.code || error?.status;
    const message = error?.message || String(error || "Error desconocido");
    return (code ? `[${code}] ` : "") + message;
  }

  function setVoteMessage(message) {
    if ($("voteMessage")) $("voteMessage").textContent = message;
  }

  function showError(message) {
    alert(message);
  }

  // ==========================================
  // 2. VOTOS: ME GUSTA / NO ME GUSTA
  // ==========================================

  function createVoteInterface() {
    if ($("votePanel")) return;

    const subtitle = document.querySelector(".subtitle");
    if (!subtitle) return;

    const style = document.createElement("style");

    style.textContent = `
      #votePanel{margin:15px auto;padding:12px;max-width:390px;width:calc(100% - 30px);border-radius:12px;text-align:center}
      #votePanel h2{font-size:16px;margin:0 0 7px}
      #voteDescription{font-size:12px;margin:0 0 10px}
      .vote-buttons{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}
      .vote-buttons button{padding:8px 12px;font-size:13px;cursor:pointer}
      #voteMessage{margin-top:8px;font-size:11px}
    `;

    document.head.appendChild(style);

    const panel = document.createElement("div");
    panel.id = "votePanel";

    panel.innerHTML = `
      <h2>¿Te gusta CHESS PLAY?</h2>
      <p id="voteDescription">¡Tu opinión nos ayuda a mejorar!</p>
      <div class="vote-buttons">
        <button id="likeButton" type="button">👍 Me gusta (<span id="likeCount">0</span>)</button>
        <button id="dislikeButton" type="button">👎 No me gusta (<span id="dislikeCount">0</span>)</button>
      </div>
      <p id="voteMessage">¡Gracias por participar!</p>
    `;

    subtitle.insertAdjacentElement("afterend", panel);

    $("likeButton").addEventListener("click", () => submitVote("like"));
    $("dislikeButton").addEventListener("click", () => submitVote("dislike"));
  }

  async function loadVoteCounts() {
    const { data, error } = await supabaseClient.from("votes").select("vote");

    if (error) throw error;

    let likes = 0;
    let dislikes = 0;

    for (const row of data || []) {
      if (row.vote === "like") likes++;
      if (row.vote === "dislike") dislikes++;
    }

    if ($("likeCount")) $("likeCount").textContent = likes;
    if ($("dislikeCount")) $("dislikeCount").textContent = dislikes;
  }

  async function loadMyVote() {
    if (!visitorId) return;

    const { data, error } = await supabaseClient
      .from("votes")
      .select("vote")
      .eq("visitor_id", visitorId)
      .maybeSingle();

    if (error) throw error;

    currentVote = data ? data.vote : null;

    if ($("voteMessage")) {
      $("voteMessage").textContent = currentVote
        ? "¡Gracias! Tu voto está guardado."
        : "¡Gracias por participar!";
    }
  }

  async function refreshVotes() {
    try {
      await loadVoteCounts();
    } catch (error) {
      console.error("Error cargando votos:", error);
      setVoteMessage("No se pudieron actualizar los totales: " + backendError(error));
    }
  }

  async function submitVote(vote) {
    if (voteBusy || !["like", "dislike"].includes(vote)) return;
    voteBusy = true;
    const buttons = [$("likeButton"), $("dislikeButton")].filter(Boolean);
    buttons.forEach(button => button.disabled = true);
    setVoteMessage("Guardando tu voto...");
    try {
      await ensureAuth();
      const { error } = await supabaseClient.from("votes").upsert(
        { visitor_id: visitorId, vote }, { onConflict: "visitor_id" }
      );
      if (error) throw error;
      currentVote = vote;
      setVoteMessage("¡Gracias! Tu voto está guardado.");
      await refreshVotes();
      if (!voteRefreshInterval) voteRefreshInterval = setInterval(refreshVotes, 8000);
    } catch (error) {
      console.error("Error guardando voto:", error);
      setVoteMessage("No se guardó tu voto: " + backendError(error));
    } finally {
      voteBusy = false;
      buttons.forEach(button => button.disabled = false);
    }
  }

  async function initializeVoting() {
    createVoteInterface();
    try {
      await ensureAuth();
      await loadVoteCounts();
      await loadMyVote();
      if (voteRefreshInterval) clearInterval(voteRefreshInterval);
      voteRefreshInterval = setInterval(refreshVotes, 8000);
    } catch (error) {
      console.error("No se pudo iniciar el sistema de votos:", error);
      setVoteMessage("Votos no disponibles: " + backendError(error));
    }
  }

  // ==========================================
  // 3. PANTALLAS Y TABLERO
  // ==========================================

  let menu = null;
  let eloMenu = null;
  let settingsMenu = null;
  let gameScreen = null;
  let onlineMenu = null;

  function showScreen(screen) {
    [menu, eloMenu, settingsMenu, gameScreen, onlineMenu].forEach(element => {
      if (element) element.hidden = true;
    });

    if (screen) screen.hidden = false;
    if (screen !== gameScreen && resultDialog?.open) resultDialog.close();
    updateBotProfile(screen);
  }

  function updateBotProfile(screen) {
    const box = $("botProfile");
    const image = $("botProfileImage");
    const name = $("botProfileName");
    const level = $("botProfileLevel");
    if (!box || !image || !name || !level) return;

    const profile = botProfiles[selectedElo];
    if (screen !== gameScreen || mode !== "bot" || !profile) {
      box.hidden = true;
      return;
    }

    // La imagen se obtiene del botón del HTML para no duplicar las URL.
    const avatar = document.querySelector(`.elo-button[data-elo="${selectedElo}"] .bot-avatar`);
    const source = avatar?.getAttribute("src");
    image.hidden = !source;
    if (source) {
      image.src = source;
      image.alt = profile.name;
    } else {
      image.removeAttribute("src");
      image.alt = "";
    }
    name.textContent = profile.name;
    level.textContent = `${selectedElo} ELO · ${profile.level}`;
    box.hidden = false;
  }

  function getBoardElement() {
    return $("board") || $("chessBoard") ||
      document.querySelector(".chess-board");
  }

  function getPieceSymbol(piece) {
    return piece ? pieces[piece.color][piece.type] : "";
  }

  function renderMoveHistory() {
    const list = $("moveList") || $("moveHistory") ||
      $("history") || $("movesList");

    if (!list || !game) return;

    list.innerHTML = "";

    const history = game.history();

    if (!history.length) {
      const empty = document.createElement("p");
      empty.className = "empty-history";
      empty.textContent = "Todavía no hay jugadas.";
      list.appendChild(empty);
      return;
    }

    for (let i = 0; i < history.length; i += 2) {
      const entry = document.createElement("div");
      entry.className = "move-entry";

      const number = document.createElement("strong");
      number.textContent = `${Math.floor(i / 2) + 1}.`;

      const white = document.createElement("span");
      white.textContent = history[i] || "";

      const black = document.createElement("span");
      black.textContent = history[i + 1] || "";

      entry.append(number, white, black);
      list.appendChild(entry);
    }

    list.scrollTop = list.scrollHeight;
  }

  // CP-006.3: el resultado bloquea el tablero hasta volver al menú.
  function showGameResult(reason, winner, returnAction = backToMenu) {
    if (!gameScreen || gameScreen.hidden) return;
    if (!resultDialog) {
      const style = document.createElement("style");
      style.textContent = `
        #cpResultDialog { box-sizing:border-box; width:min(90vw,400px); max-height:90vh;
          overflow:auto; margin:auto; padding:28px 22px; color:#fff; background:#17243a;
          border:2px solid #e4bd62; border-radius:20px; text-align:center;
          box-shadow:0 20px 70px #0008; }
        #cpResultDialog::backdrop { background:rgba(5,10,20,.72); }
        #cpResultDialog[open] { animation:cpResultEnter .23s ease-out; }
        #cpResultIcon { font-size:52px; line-height:1.2; }
        #cpResultReason { color:#d6deeb; margin:12px 0 6px; font-size:18px; font-weight:700; }
        #cpResultTitle { color:#e4bd62; font-size:clamp(23px,6vw,30px); margin:0 0 24px; }
        #cpResultDialog[data-result="win"] #cpResultTitle { color:#86e3a8; }
        #cpResultDialog[data-result="loss"] #cpResultTitle { color:#ffaaaa; }
        #cpResultDialog[data-result="draw"] #cpResultTitle { color:#e4bd62; }
        #cpResultMenu { display:block; width:100%; border:1px solid #42ad79; border-radius:12px;
          color:white; background:#176b45; font-weight:700; font-size:16px; padding:15px 10px;
          box-shadow:0 4px 0 #0d482e; cursor:pointer; }
        #cpResultMenu:hover { background:#208456; }
        #cpResultMenu:focus-visible { outline:2px solid #e4bd62; outline-offset:4px; }
        @keyframes cpResultEnter { from {opacity:0;transform:translateY(10px) scale(.96)} to {opacity:1;transform:none} }
        @media(prefers-reduced-motion:reduce) { #cpResultDialog[open] {animation:none} }
      `;
      document.head.appendChild(style);
      resultDialog = document.createElement("dialog");
      resultDialog.id = "cpResultDialog";
      resultDialog.setAttribute("aria-labelledby", "cpResultTitle");
      resultDialog.setAttribute("aria-describedby", "cpResultReason");
      resultDialog.innerHTML = '<div id="cpResultIcon" aria-hidden="true"></div>' +
        '<p id="cpResultReason"></p><h2 id="cpResultTitle"></h2>' +
        '<button id="cpResultMenu" type="button">Volver al menú principal</button>';
      resultDialog.addEventListener("cancel", event => event.preventDefault());
      document.body.appendChild(resultDialog);
    }
    if (resultDialog.open) return;
    const personal = mode === "bot" || mode === "online";
    const myColor = mode === "online" ? onlinePlayerColor : playerColor;
    const kind = reason === "unknown" ? "unknown" : winner === null ? "draw" :
      !personal ? "winner" : winner === myColor ? "win" : "loss";
    const titles = {win:"¡Ganaste la partida!",loss:"Perdiste la partida",draw:"¡Empataste!",
      winner:winner === "w" ? "¡Ganaron las blancas!" : "¡Ganaron las negras!",unknown:"La partida ha terminado"};
    const reasons = {checkmate:"¡Jaque mate!",draw:"Tablas",timeout:"Tiempo agotado",
      resignation:"Rendición",abandonment:"Abandono",completed:"Partida finalizada",unknown:"Partida finalizada"};
    resultDialog.dataset.result = kind;
    $("cpResultIcon").textContent = kind === "win" || kind === "winner" ? "🏆" : kind === "loss" ? "♟" : kind === "draw" ? "🤝" : "♟";
    $("cpResultReason").textContent = reasons[reason] || reasons.unknown;
    $("cpResultTitle").textContent = kind === "draw" && !personal ? "¡Empate!" : titles[kind];
    const button = $("cpResultMenu");
    button.disabled = false;
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      try { await returnAction(); }
      catch (error) { console.error("No se pudo volver al menú:", error); button.disabled = false; }
    };
    resultDialog.showModal();
    button.focus();
  }

  function updateGameStatus() {
    const statusElement = $("status") ||
      $("gameStatus") || $("turnStatus");

    if (!statusElement || !game) return;

    if (game.in_checkmate()) {
      statusElement.textContent = "¡Jaque mate! Ganaron las " +
        (game.turn() === "w" ? "negras" : "blancas") + ".";
      if (mode !== "online") showGameResult("checkmate", game.turn() === "w" ? "b" : "w");

    } else if (game.in_draw()) {
      statusElement.textContent = "¡Empate!";
      if (mode !== "online") showGameResult("draw", null);

    } else if (game.in_check()) {
      statusElement.textContent = "¡Jaque!";

    } else {
      statusElement.textContent = game.turn() === "w"
        ? "Turno de las blancas"
        : "Turno de las negras";
    }
  }
  
  // ==========================================
  // 4. TABLERO, SONIDOS Y MOVIMIENTOS
  // ==========================================

  function renderBoard() {
    const boardElement = getBoardElement();
    if (!boardElement || !game) return;
    boardElement.innerHTML = "";
    const position = game.board();
    const flipped = mode !== "friend" && playerColor === "b";

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = flipped ? 7 - row : row;
        const c = flipped ? 7 - col : col;
        const piece = position[r][c];
        const squareName = "abcdefgh"[c] + (8 - r);
        const square = document.createElement("div");
        square.className = (r + c) % 2 === 0
          ? "square light" : "square dark";
        square.dataset.square = squareName;
        square.setAttribute("aria-label", squareName);
        if (selectedSquare === squareName) square.classList.add("selected");
        if (piece) {
          const pieceElement = document.createElement("span");
          pieceElement.className = "chess-piece " +
            (piece.color === "w" ? "piece-white" : "piece-black");
          pieceElement.textContent = getPieceSymbol(piece);
          square.appendChild(pieceElement);
        }
        square.addEventListener("click", () => handleSquareClick(squareName));
        boardElement.appendChild(square);
      }
    }
    renderMoveHistory();
    updateGameStatus();
  }

  function playSound(type = "move") {
    if (!soundEnabled) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const audio = new AudioContext();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const frequencies = { move: 420, capture: 250, check: 620, end: 180 };
      oscillator.frequency.value = frequencies[type] || 420;
      gain.gain.value = soundVolume * 0.08;
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start();
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.12);
      oscillator.stop(audio.currentTime + 0.12);
      oscillator.onended = () => audio.close();
    } catch (error) {
      console.warn("No se pudo reproducir el sonido:", error);
    }
  }

  function makeMove(from, to, promotion = "q") {
    if (!game || game.game_over()) return false;
    if (mode === "friend" && timeMode === "timed" &&
        (whiteTime <= 0 || blackTime <= 0)) return false;
    if (mode === "online" && (onlineGameEnding || onlineClockFinishing)) return false;
    if (!game.get(from)) return false;
    const move = game.move({ from, to, promotion });
    if (!move) return false;
    selectedSquare = null;
    if (move.captured) playSound("capture");
    else if (game.in_check()) playSound("check");
    else playSound("move");
    renderBoard();
    if (game.game_over()) {
      playSound("end");
      stopClock();
    }
    return true;
  }

  function handleSquareClick(squareName) {
    if (!game || game.game_over() || botThinking) return;
    if (mode === "friend" && timeMode === "timed" &&
        (whiteTime <= 0 || blackTime <= 0)) return;
    if (mode === "bot" && game.turn() !== playerColor) return;
    if (mode === "online" && (onlineGameEnding || onlineClockFinishing)) return;
    if (mode === "online" && game.turn() !== onlinePlayerColor) {
      setOnlineStatus("Espera tu turno.");
      return;
    }
    const piece = game.get(squareName);
    if (!selectedSquare) {
      if (piece && piece.color === game.turn()) {
        selectedSquare = squareName;
        renderBoard();
      }
      return;
    }
    if (selectedSquare === squareName) {
      selectedSquare = null;
      renderBoard();
      return;
    }
    if (piece && piece.color === game.turn()) {
      selectedSquare = squareName;
      renderBoard();
      return;
    }
    const moved = makeMove(selectedSquare, squareName);
    if (moved && mode === "bot" && !game.game_over()) scheduleBotTurn();
    else if (!moved) {
      selectedSquare = null;
      renderBoard();
    }
  }

  // ==========================================
  // 5. BOTS
  // ==========================================

  function evaluateBoard() {
    let score = 0;
    const position = game.board();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = position[row][col];
        if (!piece) continue;
        const value = pieceValues[piece.type];
        score += piece.color === "w" ? value : -value;
      }
    }
    return score;
  }

  function bobbyMove() {
    const moves = game.moves();
    return moves.length ? moves[Math.floor(Math.random() * moves.length)] : null;
  }

  function patrickMove() {
    const moves = game.moves();
    if (!moves.length) return null;
    const scoredMoves = [];
    for (const move of moves) {
      game.move(move);
      let score = evaluateBoard();
      if (game.in_check()) score += game.turn() === "w" ? -35 : 35;
      score += (Math.random() - 0.5) * 180;
      game.undo();
      scoredMoves.push({ move, score: game.turn() === "w" ? score : -score });
    }
    scoredMoves.sort((a, b) => b.score - a.score);
    const choices = scoredMoves.slice(0, Math.min(5, scoredMoves.length));
    return choices[Math.floor(Math.random() * choices.length)].move;
  }

  function minimax(depth, alpha, beta, maximizing) {
    if (depth === 0 || game.game_over()) return evaluateBoard();
    const moves = game.moves();
    if (maximizing) {
      let best = -Infinity;
      for (const move of moves) {
        game.move(move);
        const score = minimax(depth - 1, alpha, beta, false);
        game.undo();
        best = Math.max(best, score);
        alpha = Math.max(alpha, score);
        if (beta <= alpha) break;
      }
      return best;
    }
    let best = Infinity;
    for (const move of moves) {
      game.move(move);
      const score = minimax(depth - 1, alpha, beta, true);
      game.undo();
      best = Math.min(best, score);
      beta = Math.min(beta, score);
      if (beta <= alpha) break;
    }
    return best;
  }

  function juanMove() {
    const moves = game.moves();
    if (!moves.length) return null;
    let bestMove = null;
    let bestScore = game.turn() === "w" ? -Infinity : Infinity;
    for (const move of moves) {
      game.move(move);
      const score = minimax(2, -Infinity, Infinity, game.turn() === "w");
      game.undo();
      if (game.turn() === "w" && score > bestScore) {
        bestScore = score;
        bestMove = move;
      } else if (game.turn() === "b" && score < bestScore) {
        bestScore = score;
        bestMove = move;
      }
    }
    return bestMove;
  }

  function chooseBotMove() {
    if (selectedElo <= 100) return bobbyMove();
    if (selectedElo <= 500) return patrickMove();
    return juanMove();
  }

  function scheduleBotTurn() {
    if (mode !== "bot" || game.game_over() || game.turn() === playerColor) return;
    botThinking = true;
    if (botTimer) clearTimeout(botTimer);
    botTimer = setTimeout(() => {
      const move = chooseBotMove();
      if (move && !game.game_over()) {
        const made = game.move(move);
        if (made) {
          selectedSquare = null;
          playSound(game.in_check() ? "check" : "move");
          renderBoard();
        }
      }
      botThinking = false;
      if (game.game_over()) {
        playSound("end");
        stopClock();
      }
    }, selectedElo >= 1000 ? 450 : 650);
  }

  // ==========================================
  // 6. RELOJ LOCAL (PARTIDAS CON AMIGOS)
  // ==========================================

  function formatClock(milliseconds) {
    const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
  }

  function showClock(show) {
    const display = $("clockDisplay");
    if (display) display.hidden = !show;
  }

  function updateClockDisplay() {
    if ($("whiteClock")) $("whiteClock").textContent = formatClock(whiteTime * 1000);
    if ($("blackClock")) $("blackClock").textContent = formatClock(blackTime * 1000);
  }

  function stopClock() {
    if (clockInterval) clearInterval(clockInterval);
    if (onlineClockInterval) clearInterval(onlineClockInterval);
    clockInterval = null;
    onlineClockInterval = null;
  }

  function startClock() {
    stopClock();
    if (mode === "online" || timeMode === "none" || mode !== "friend") {
      showClock(false);
      return;
    }
    whiteTime = timeMinutes * 60;
    blackTime = timeMinutes * 60;
    showClock(true);
    updateClockDisplay();
    clockInterval = setInterval(() => {
      if (!game || game.game_over()) {
        stopClock();
        return;
      }
      if (game.turn() === "w") whiteTime--;
      else blackTime--;
      updateClockDisplay();
      if (whiteTime <= 0 || blackTime <= 0) {
        whiteTime = Math.max(0, whiteTime);
        blackTime = Math.max(0, blackTime);
        updateClockDisplay();
        stopClock();
        const status = $("status");
        if (status) status.textContent = whiteTime <= 0
          ? "¡Se acabó el tiempo de las blancas!"
          : "¡Se acabó el tiempo de las negras!";
        showGameResult("timeout", whiteTime <= 0 ? "b" : "w");
      }
    }, 1000);
  }

  // ==========================================
  // 7. RELOJ EN LÍNEA: 3:00 PARA CADA JUGADOR
  // ==========================================

  function getOnlineRemaining(now = Date.now()) {
    let whiteMs = Math.max(0, Number(onlineClock.whiteMs) || 0);
    let blackMs = Math.max(0, Number(onlineClock.blackMs) || 0);
    if (onlineClock.startedAt !== null && onlineClock.startedAt !== undefined) {
      const elapsed = Math.max(0, now - onlineClock.startedAt);
      if (onlineClock.activeColor === "w") whiteMs = Math.max(0, whiteMs - elapsed);
      else if (onlineClock.activeColor === "b") blackMs = Math.max(0, blackMs - elapsed);
    }
    return { whiteMs, blackMs };
  }

  function applyOnlineClockRow(row) {
    if (!row) return;
    onlineClock.whiteMs = Number(row.white_time_ms ?? ONLINE_START_MS);
    onlineClock.blackMs = Number(row.black_time_ms ?? ONLINE_START_MS);
    onlineClock.activeColor = row.active_color === "b" ? "b" : "w";
    onlineClock.startedAt = row.clock_started_at ? Date.parse(row.clock_started_at) : null;
    if (!Number.isFinite(onlineClock.startedAt)) onlineClock.startedAt = null;
    updateOnlineClockDisplay();
  }

  function updateOnlineClockDisplay() {
    if (mode !== "online") return;
    const remaining = getOnlineRemaining();
    if ($("whiteClock")) $("whiteClock").textContent = formatClock(remaining.whiteMs);
    if ($("blackClock")) $("blackClock").textContent = formatClock(remaining.blackMs);
  }

  async function finishOnlineOnTime(loser) {
    if (onlineClockFinishing || onlineGameEnding || onlineSaving || !onlineGameId) return;
    const id = onlineGameId;
    const startedAt = onlineClock.startedAt;
    if (startedAt === null || onlineClock.activeColor !== loser || Date.now() - onlineTimeoutAttemptAt < 2000) return;
    onlineTimeoutAttemptAt = Date.now();
    onlineClockFinishing = true;
    const remaining = getOnlineRemaining();
    if (loser === "w") remaining.whiteMs = 0;
    else remaining.blackMs = 0;
    try {
      const { data, error } = await supabaseClient.from("online_games").update({
        white_time_ms: Math.floor(remaining.whiteMs),
        black_time_ms: Math.floor(remaining.blackMs),
        clock_started_at: null,
        active_color: loser,
        clock_increment_ms: 0,
        status: "finished",
        pgn: `${game ? game.pgn() : ""}\n[Result "${loser === "w" ? "0-1" : "1-0"}"]\n[Termination "timeout"]`,
        updated_at: new Date().toISOString()
      }).eq("id", id).eq("status", "playing").eq("active_color", loser)
        .eq("clock_started_at", new Date(startedAt).toISOString()).select("*").maybeSingle();
      if (error) throw error;
      if (id !== onlineGameId) return;
      if (data) {
        applyOnlineClockRow(data);
        handleOnlineFinished(data);
      } else {
        await checkOpponentPresence();
      }
    } catch (error) {
      console.error("No se pudo guardar el final por tiempo:", error);
      setOnlineStatus("No se pudo confirmar el final por tiempo: " + backendError(error));
    } finally {
      onlineClockFinishing = false;
    }
  }

  function tickOnlineClock() {
    if (mode !== "online" || !game || game.game_over() || onlineGameEnding || onlineClockFinishing || onlineSaving) return;
    const remaining = getOnlineRemaining();
    if ($("whiteClock")) $("whiteClock").textContent = formatClock(remaining.whiteMs);
    if ($("blackClock")) $("blackClock").textContent = formatClock(remaining.blackMs);
    if (onlineClock.activeColor === "w" && remaining.whiteMs <= 0) {
      finishOnlineOnTime("w");
    } else if (onlineClock.activeColor === "b" && remaining.blackMs <= 0) {
      finishOnlineOnTime("b");
    }
  }

  async function initializeOnlineClock(row) {
    let currentRow = row;
    if (!currentRow.clock_started_at) {
      const now = new Date().toISOString();
      const update = {
        white_time_ms: Number(currentRow.white_time_ms ?? ONLINE_START_MS),
        black_time_ms: Number(currentRow.black_time_ms ?? ONLINE_START_MS),
        clock_started_at: now,
        active_color: currentRow.active_color === "b" ? "b" : "w",
        clock_increment_ms: 0
      };
      const { data: initialized, error } = await supabaseClient
        .from("online_games")
        .update(update)
        .eq("id", onlineGameId)
        .is("clock_started_at", null)
        .eq("status", "playing")
        .select("*")
        .maybeSingle();
      if (error) throw error;
      if (initialized) currentRow = initialized;
      else {
        const latest = await supabaseClient.from("online_games")
          .select("*").eq("id", onlineGameId).single();
        if (latest.error) throw latest.error;
        currentRow = latest.data;
      }
    }
    applyOnlineClockRow(currentRow);
    showClock(true);
    stopClock();
    onlineClockInterval = setInterval(tickOnlineClock, 200);
    tickOnlineClock();
  }

  // ==========================================
  // 7B. ABANDONO, RESIGNACIÓN Y CONEXIÓN
  // ==========================================

  function stopOnlinePresence() {
    if (onlinePresenceInterval) clearInterval(onlinePresenceInterval);
    if (onlineDisconnectInterval) clearInterval(onlineDisconnectInterval);
    onlinePresenceInterval = null;
    onlineDisconnectInterval = null;
  }

  function showOnlineEndMessage(message) {
    const status = $("status") || $("gameStatus") || $("turnStatus");
    if (status) status.textContent = message;
    setOnlineStatus(message);
  }

  function showConfirmedOnlineResult(message, reason, winner) {
    if (onlineGameEnding) return;
    onlineGameEnding = true;
    stopClock();
    stopOnlinePresence();
    showOnlineEndMessage(message);
    showOnlineResignButton(false);
    showGameResult(reason, winner, async () => {
      // La partida ya está confirmada como terminada por Supabase.
      // No volver a declarar abandono ni depender de la red para mostrar el menú.
      const subscription = onlineSubscription;
      onlineSubscription = null;
      onlineGameId = null;
      onlinePlayerColor = null;
      mode = "friend";
      selectedSquare = null;
      showClock(false);
      showScreen(menu);
      onlineGameEnding = false;
      onlineClockFinishing = false;
      onlineSaving = false;
      showOnlineResignButton(false);
      setOnlineStatus("La partida terminó. Puedes buscar otro rival.");
      if (subscription && supabaseClient) {
        try { await supabaseClient.removeChannel(subscription); }
        catch (error) { console.warn("No se pudo cerrar el canal:", error); }
      }
    });
  }

  async function finishOnlineGame(reason, loserColor, staleSignal = null) {
    if (!onlineGameId || !supabaseClient || onlineGameEnding || onlineClockFinishing) return;
    onlineClockFinishing = true;
    const winnerColor = loserColor === "w" ? "b" : "w";
    const id = onlineGameId;
    try {
      let query = supabaseClient.from("online_games").update({
        status: "finished",
        pgn: `${game ? game.pgn() : ""}\n[Result "${winnerColor === "w" ? "1-0" : "0-1"}"]\n[Termination "${reason}"]`,
        clock_started_at: null,
        updated_at: new Date().toISOString()
      }).eq("id", id).eq("status", "playing");
      if (staleSignal) query = query.eq(staleSignal.column, staleSignal.value);
      const { data, error } = await query.select("*").maybeSingle();
      if (error) throw error;
      if (id !== onlineGameId) return;
      if (data) {
        applyOnlineClockRow(data);
        handleOnlineFinished(data);
      } else {
        const latest = await supabaseClient.from("online_games").select("*").eq("id", id).single();
        if (latest.error) throw latest.error;
        if (id === onlineGameId) syncOnlineRow(latest.data);
      }
    } catch (error) {
      console.error("No se pudo terminar la partida:", error);
      onlineClockFinishing = false;
      setOnlineStatus("No se pudo terminar la partida: " + backendError(error));
    } finally {
      onlineClockFinishing = false;
    }
  }

  function showPresenceMessage(message) {
    if (!gameScreen) return;
    let label = $("onlinePresenceStatus");
    if (!label) {
      label = document.createElement("p");
      label.id = "onlinePresenceStatus";
      label.setAttribute("role", "status");
      gameScreen.appendChild(label);
    }
    label.hidden = mode !== "online";
    label.textContent = message;
  }

  function syncOnlineRow(row) {
    if (!row || mode !== "online" || !game || row.id !== onlineGameId || onlineGameEnding) return;
    if (row.status === "finished") {
      if (row.fen && row.fen !== game.fen()) { game.load(row.fen); renderBoard(); }
      applyOnlineClockRow(row);
      handleOnlineFinished(row);
      return;
    }
    if (onlineSaving) return;
    if (row.fen && row.fen !== game.fen()) {
      game.load(row.fen);
      selectedSquare = null;
      renderBoard();
    }
    applyOnlineClockRow(row);
  }

  async function checkOpponentPresence() {
    if (mode !== "online" || !onlineGameId || onlineGameEnding || onlinePresenceBusy) return;
    onlinePresenceBusy = true;
    const id = onlineGameId;
    const color = onlinePlayerColor;
    const mine = color === "w" ? "white_last_seen" : "black_last_seen";
    const rival = color === "w" ? "black_last_seen" : "white_last_seen";
    try {
      // Primero confirmar que la partida sigue abierta y que las columnas existen.
      let { data, error } = await supabaseClient.from("online_games").select("*").eq("id", id).single();
      if (error) throw error;
      if (id !== onlineGameId || onlineGameEnding || mode !== "online") return;
      syncOnlineRow(data);
      if (data.status !== "playing" || onlineGameEnding) return;
      if (!onlinePresenceEnabled) {
        showPresenceMessage("Detección de desconexión no disponible: faltan columnas de presencia.");
        return;
      }
      // Escribir solamente nuestra señal; jamás la del rival ni su reloj.
      const heartbeat = await supabaseClient.from("online_games")
        .update({ [mine]: new Date().toISOString() }).eq("id", id).eq("status", "playing")
        .select("*").maybeSingle();
      if (heartbeat.error) throw heartbeat.error;
      if (id !== onlineGameId || onlineGameEnding) return;
      if (!heartbeat.data) {
        showPresenceMessage("No se pudo confirmar tu conexión; no se declarará abandono.");
        return;
      }
      data = heartbeat.data;
      syncOnlineRow(data);
      if (onlineGameEnding || data.status !== "playing") return;
      const seen = Date.parse(data[rival]);
      if (!Number.isFinite(seen)) {
        showPresenceMessage("Esperando la primera señal del rival...");
        return;
      }
      // Medir cuánto tiempo permanece la señal sin cambiar, sin comparar relojes de dispositivos.
      if (onlineRivalSignal !== data[rival]) {
        onlineRivalSignal = data[rival];
        onlineRivalSignalAt = Date.now();
      }
      const elapsed = Math.max(0, Date.now() - onlineRivalSignalAt);
      if (elapsed >= ONLINE_DISCONNECT_MS && !onlineSaving && !onlineClockFinishing) {
        showPresenceMessage("El rival lleva 90 segundos sin enviar señal. Comprobando abandono...");
        await finishOnlineGame("abandonment", color === "w" ? "b" : "w", { column: rival, value: data[rival] });
      } else if (elapsed > ONLINE_HEARTBEAT_MS * 3) {
        showPresenceMessage("Rival sin señal: " + Math.max(0, Math.ceil((ONLINE_DISCONNECT_MS - elapsed) / 1000)) + " s para confirmar abandono.");
      } else {
        showPresenceMessage("Rival conectado");
      }
    } catch (error) {
      console.warn("Error comprobando conexión:", error);
      if (id === onlineGameId && !onlineGameEnding) showPresenceMessage("No se pudo comprobar la conexión: " + backendError(error));
    } finally {
      onlinePresenceBusy = false;
    }
  }

  function startOnlinePresence(row) {
    stopOnlinePresence();
    onlineRivalSignal = null;
    onlineRivalSignalAt = 0;
    onlinePresenceEnabled = Object.hasOwn(row, "white_last_seen") && Object.hasOwn(row, "black_last_seen");
    onlineDisconnectInterval = setInterval(checkOpponentPresence, ONLINE_HEARTBEAT_MS);
    checkOpponentPresence();
  }

  function handleOnlineFinished(row) {
    if (!row || row.status !== "finished" || onlineGameEnding) return;
    const pgn = String(row.pgn || "");
    const results = Array.from(pgn.matchAll(/\[Result "(1-0|0-1|1\/2-1\/2)"\]/g));
    const result = results[results.length - 1]?.[1] || pgn.trim().match(/(?:^|\s)(1-0|0-1|1\/2-1\/2)$/)?.[1];
    const reasons = Array.from(pgn.matchAll(/\[Termination "(resignation|abandonment|timeout)"\]/g));
    let reason = reasons[reasons.length - 1]?.[1];
    let winner = result === "1-0" ? "w" : result === "0-1" ? "b" : null;
    // La posición final identifica el mate aunque el PGN antiguo no incluya resultado.
    if (!reason && game && game.in_checkmate()) {
      reason = "checkmate";
      winner = game.turn() === "w" ? "b" : "w";
    } else if (!reason && (result === "1/2-1/2" || (game && game.in_draw()))) {
      reason = "draw";
      winner = null;
    }
    if (!reason) reason = winner ? "completed" : "unknown";
    if (winner === null && reason !== "draw") reason = "unknown";
    const message = reason === "draw" ? "¡Empate!" : reason === "unknown" ? "La partida ha terminado." :
      winner === onlinePlayerColor ? "¡Ganaste la partida!" : "Perdiste la partida.";
    showConfirmedOnlineResult(message, reason, winner);
  }

  function createOnlineResignButton() {
    if (onlineResignButton || !gameScreen) return;
    const style = document.createElement("style");
    style.textContent = `#onlineResignWrap{display:none;text-align:center;margin:12px auto}#onlineResignButton{background:#b42318;color:white;border:0;border-radius:9px;padding:10px 22px;font-size:15px;font-weight:700;cursor:pointer}#onlineResignButton:disabled{opacity:.55;cursor:default}`;
    document.head.appendChild(style);
    const wrap = document.createElement("div");
    wrap.id = "onlineResignWrap";
    const button = document.createElement("button");
    button.id = "onlineResignButton";
    button.type = "button";
    button.textContent = "Resignar";
    button.addEventListener("click", async () => {
      if (!confirm("¿Seguro que quieres resignar? Tu oponente ganará.")) return;
      button.disabled = true;
      await finishOnlineGame("resignation", onlinePlayerColor);
      button.disabled = false;
    });
    wrap.appendChild(button);
    gameScreen.appendChild(wrap);
    onlineResignButton = wrap;
  }

  function showOnlineResignButton(show) {
    createOnlineResignButton();
    if (onlineResignButton) onlineResignButton.style.display = show ? "block" : "none";
    if ($("onlinePresenceStatus")) $("onlinePresenceStatus").hidden = !show;
  }

  // ==========================================
  // 8. INICIAR / REINICIAR / DESHACER PARTIDA
  // ==========================================

  function startGame(nextMode, elo = 100, preservedColor = null) {
    stopClock();
    if (botTimer) {
      clearTimeout(botTimer);
      botTimer = null;
    }
    botThinking = false;
    selectedSquare = null;
    mode = nextMode;
    selectedElo = elo;
    playerColor = preservedColor || (settingsColor === "black" ? "b" : "w");
    if (settingsColor === "random" && !preservedColor) {
      playerColor = Math.random() < 0.5 ? "w" : "b";
    }
    game = new window.Chess();
    if ($("gameModeTitle")) {
      $("gameModeTitle").textContent = mode === "bot"
        ? "CHESS PLAY — CONTRA EL BOT"
        : "CHESS PLAY — DOS JUGADORES";
    }
    if ($("selectedElo")) {
      const profile = botProfiles[selectedElo];
      $("selectedElo").textContent = mode === "bot"
        ? `Rival: ${profile ? profile.name + " · " : ""}${selectedElo} ELO`
        : "Partida entre amigos";
    }
    showScreen(gameScreen);
    showOnlineResignButton(false);
    startClock();
    renderBoard();
    if (mode === "bot" && game.turn() !== playerColor) scheduleBotTurn();
  }

  function restartGame() {
    if (mode === "online") {
      showError("En una partida en línea no puedes reiniciar la partida.");
      return;
    }
    startGame(mode, selectedElo, playerColor);
  }

  function undoMove() {
    if (!game || mode === "online") return;
    if (botTimer) {
      clearTimeout(botTimer);
      botTimer = null;
    }
    botThinking = false;
    if (game.undo()) {
      if (mode === "bot" && game.turn() !== playerColor) game.undo();
      selectedSquare = null;
      renderBoard();
      if (mode === "bot" && game.turn() !== playerColor) scheduleBotTurn();
    }
  }

  // ==========================================
  // 9. CONFIGURACIÓN
  // ==========================================

  function initializeSettings() {
    document.querySelectorAll(".color-option").forEach(button => {
      button.addEventListener("click", () => {
        settingsColor = button.dataset.color || "random";
        document.querySelectorAll(".color-option").forEach(item => {
          item.classList.toggle("active", item === button);
        });
      });
    });

    document.querySelectorAll(".time-option").forEach(button => {
      button.addEventListener("click", () => {
        timeMode = button.dataset.time === "timed" ? "timed" : "none";
        document.querySelectorAll(".time-option").forEach(item => {
          item.classList.toggle("active", item === button);
        });
        if ($("timeOptions")) $("timeOptions").hidden = timeMode !== "timed";
      });
    });

    document.querySelectorAll(".clock-option").forEach(button => {
      button.addEventListener("click", () => {
        timeMinutes = Number(button.dataset.minutes) || 3;
        document.querySelectorAll(".clock-option").forEach(item => {
          item.classList.toggle("active", item === button);
        });
      });
    });

    const soundButton = $("sound");
    if (soundButton) {
      soundButton.addEventListener("click", () => {
        soundEnabled = !soundEnabled;
        soundButton.textContent = soundEnabled ? "🔊 Sonido: SÍ" : "🔇 Sonido: NO";
        soundButton.setAttribute("aria-pressed", String(soundEnabled));
      });
    }

    const volumeControl = $("volume");
    if (volumeControl) {
      soundVolume = Number(volumeControl.value) / 100;
      if ($("volumeValue")) $("volumeValue").textContent = `${volumeControl.value}%`;
      volumeControl.addEventListener("input", () => {
        soundVolume = Number(volumeControl.value) / 100;
        if ($("volumeValue")) $("volumeValue").textContent = `${volumeControl.value}%`;
      });
    }

    const back = $("backFromSettings");
    if (back) back.addEventListener("click", () => showScreen(menu));
  }

  // ==========================================
  // 10. MENÚ PRINCIPAL Y BOTONES
  // ==========================================

  function initializeMenuButtons() {
    if ($("friendMode")) {
      $("friendMode").addEventListener("click", () => startGame("friend"));
    }
    if ($("botMode")) $("botMode").addEventListener("click", () => showScreen(eloMenu));
    if ($("settingsButton")) {
      $("settingsButton").addEventListener("click", () => showScreen(settingsMenu));
    }
    if ($("backFromElo")) $("backFromElo").addEventListener("click", () => showScreen(menu));

    document.querySelectorAll(".elo-button").forEach(button => {
      button.addEventListener("click", () => {
        const elo = Number(button.dataset.elo || button.textContent.match(/\d+/)?.[0]);
        if ([100, 500, 1000].includes(elo)) startGame("bot", elo, "w");
      });
    });

    if ($("restart")) $("restart").addEventListener("click", restartGame);
    if ($("undo")) $("undo").addEventListener("click", undoMove);
    if ($("backToMenu")) $("backToMenu").addEventListener("click", backToMenu);
  }

  // ==========================================
  // 11. JUGAR EN LÍNEA: ENLACE Y BÚSQUEDA
  // ==========================================

  function setOnlineStatus(message) {
    if ($("onlineStatus")) $("onlineStatus").textContent = message;
  }

  function prepareGameLink() {
    const linkInput = $("gameLink");
    if (linkInput) {
      const url = new URL(window.location.href);
      url.search = "";
      url.hash = "";
      url.pathname = url.pathname.replace(/\/index\.html$/, "/");
      linkInput.value = url.href;
    }
  }

  async function copyGameLink() {
    const linkInput = $("gameLink");
    if (!linkInput) return;
    try {
      await navigator.clipboard.writeText(linkInput.value);
      if (!matchmakingBusy && matchmakingTimer === null) setOnlineStatus("¡Enlace copiado! Puedes compartirlo.");
    } catch (error) {
      linkInput.focus();
      linkInput.select();
      try {
        document.execCommand("copy");
        if (!matchmakingBusy && matchmakingTimer === null) setOnlineStatus("¡Enlace copiado! Puedes compartirlo.");
      } catch (copyError) {
        showError("No se pudo copiar. Selecciona y copia el enlace.");
      }
    }
  }

  // Bloquear dobles búsquedas y evitar cancelar mientras se confirma una partida.
  function updateMatchmakingButtons() {
    const start = $("findOpponent");
    const back = $("backFromOnline");
    if (start) start.disabled = matchmakingBusy || matchmakingTimer !== null;
    if (back) back.disabled = matchmakingBusy;
  }

  async function findOpponent() {
    if (matchmakingBusy || matchmakingTimer !== null) return;
    stopMatchmakingPolling();
    matchmakingBusy = true;
    updateMatchmakingButtons();
    const generation = matchmakingGeneration;
    try {
      setOnlineStatus("🔎 Comprobando si ya tienes una partida...");
      await ensureAuth();
      if (generation !== matchmakingGeneration) return;
      const existing = await supabaseClient.from("online_games")
        .select("*")
        .or(`white_player.eq.${visitorId},black_player.eq.${visitorId}`)
        .eq("status", "playing")
        .order("updated_at", { ascending: false })
        .limit(1);
      if (generation !== matchmakingGeneration) return;
      if (existing.error) throw existing.error;
      if (existing.data && existing.data.length) {
        const oldGame = existing.data[0];
        const oldColor = oldGame.white_player === visitorId ? "white" : "black";
        setOnlineStatus("Encontré tu partida anterior. Volviendo a ella...");
        await startOnlineGame(oldGame.id, oldColor);
        return;
      }
      setOnlineStatus("🔎 Buscando rival...");
      const deadline = performance.now() + MATCHMAKING_WAIT_MS;
      const { data, error } = await supabaseClient.rpc("find_online_opponent");
      if (generation !== matchmakingGeneration) return;
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (result && result.game_id) {
        setOnlineStatus("¡Rival encontrado! Preparando partida...");
        await startOnlineGame(result.game_id, result.player_color);
      } else if (result && result.waiting === true) {
        startMatchmakingPolling(deadline);
      } else {
        throw new Error("Respuesta inesperada al buscar rival.");
      }
    } catch (error) {
      console.error("Error buscando rival:", error);
      if (generation === matchmakingGeneration) setOnlineStatus("No se pudo buscar rival: " + backendError(error));
    } finally {
      matchmakingBusy = false;
      updateMatchmakingButtons();
    }
  }

  function startMatchmakingPolling(deadline) {
    stopMatchmakingPolling();
    const generation = matchmakingGeneration;
    let pollBusy = false;
    matchmakingTimer = setInterval(async () => {
      if (pollBusy || matchmakingBusy || generation !== matchmakingGeneration) return;
      pollBusy = true;
      try {
        const { data, error } = await supabaseClient
          .from("online_games")
          .select("*")
          .or(`white_player.eq.${visitorId},black_player.eq.${visitorId}`)
          .eq("status", "playing")
          .order("updated_at", { ascending: false })
          .limit(1);
        if (generation !== matchmakingGeneration) return;
        if (error) throw error;
        if (data && data.length) {
          const foundGame = data[0];
          const color = foundGame.white_player === visitorId ? "white" : "black";
          matchmakingBusy = true;
          stopMatchmakingPolling();
          updateMatchmakingButtons();
          try {
            setOnlineStatus("¡Rival encontrado! Preparando partida...");
            await startOnlineGame(foundGame.id, color);
          } finally {
            matchmakingBusy = false;
            updateMatchmakingButtons();
          }
        }
      } catch (error) {
        console.error("Error comprobando partida:", error);
        if (generation === matchmakingGeneration) setOnlineStatus("Comprobando conexión... " + backendError(error));
      } finally {
        pollBusy = false;
      }
    }, 1500);
    matchmakingTimeout = setTimeout(() => {
      if (generation === matchmakingGeneration) void endMatchmakingSearch(false);
    }, Math.max(0, deadline - performance.now()));
    updateMatchmakingButtons();
  }

  // La función SQL comparte el bloqueo del emparejamiento: si apareció un
  // rival justo antes de cancelar, devuelve la partida en lugar de perderla.
  async function endMatchmakingSearch(goBack) {
    if (matchmakingBusy || matchmakingTimer === null) return;
    matchmakingBusy = true;
    stopMatchmakingPolling();
    updateMatchmakingButtons();
    try {
      setOnlineStatus("Comprobando si hay un rival disponible...");
      const { data, error } = await supabaseClient.rpc("cancel_online_search");
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (!result || !Object.hasOwn(result, "game_id")) {
        throw new Error("No se pudo confirmar el final de la búsqueda.");
      }
      if (result.game_id) {
        setOnlineStatus("¡Rival encontrado! Preparando partida...");
        await startOnlineGame(result.game_id, result.player_color);
      } else if (goBack) {
        showScreen(menu);
        setOnlineStatus("¡Prepárate para encontrar un rival!");
      } else {
        setOnlineStatus("No hay nadie disponible en línea. Puedes volver a intentarlo.");
      }
    } catch (error) {
      console.error("Error finalizando búsqueda:", error);
      setOnlineStatus("No se pudo confirmar la búsqueda: " + backendError(error) + ". Inténtalo de nuevo.");
    } finally {
      matchmakingBusy = false;
      updateMatchmakingButtons();
    }
  }

  function stopMatchmakingPolling() {
    if (matchmakingTimer !== null) clearInterval(matchmakingTimer);
    if (matchmakingTimeout !== null) clearTimeout(matchmakingTimeout);
    matchmakingTimer = null;
    matchmakingTimeout = null;
    matchmakingGeneration++;
  }

  async function leaveOnlineQueue() {
    stopMatchmakingPolling();
    if (!visitorId || !supabaseClient) return;
    try {
      await supabaseClient.from("online_queue").delete().eq("user_id", visitorId);
    } catch (error) {
      console.warn("No se pudo salir de la cola:", error);
    }
  }

  // ==========================================
  // 12. ABRIR UNA PARTIDA EN LÍNEA
  // ==========================================

  async function startOnlineGame(gameId, color) {
    stopMatchmakingPolling();
    stopClock();
    onlineClockFinishing = false;
    onlineTimeoutAttemptAt = 0;
    onlineGameEnding = false;
    stopOnlinePresence();
    onlineGameId = gameId;
    onlinePlayerColor = color === "black" || color === "b" ? "b" : "w";
    playerColor = onlinePlayerColor;
    mode = "online";
    selectedSquare = null;
    botThinking = false;

    const { data, error } = await supabaseClient
      .from("online_games").select("*").eq("id", gameId).single();
    if (error || !data) {
      onlineGameId = null;
      onlinePlayerColor = null;
      mode = "friend";
      console.error("No se pudo cargar la partida:", error);
      setOnlineStatus("No se pudo abrir la partida: " + backendError(error));
      return;
    }

    game = new window.Chess();
    if (data.fen) game.load(data.fen);
    if ($("gameModeTitle")) $("gameModeTitle").textContent = "🌎 CHESS PLAY — EN LÍNEA";
    if ($("selectedElo")) {
      $("selectedElo").textContent = onlinePlayerColor === "w"
        ? "Juegas con blancas"
        : "Juegas con negras";
    }

    try {
      if (data.status === "playing") await initializeOnlineClock(data);
    } catch (clockError) {
      console.error("Error iniciando el reloj en línea:", clockError);
      stopClock();
      onlineGameId = null;
      onlinePlayerColor = null;
      mode = "friend";
      setOnlineStatus("No se pudo iniciar el reloj: " + backendError(clockError));
      return;
    }

    showScreen(gameScreen);
    showClock(true);
    showOnlineResignButton(true);
    renderBoard();
    subscribeToOnlineGame(gameId);
    if (data.status !== "playing") handleOnlineFinished(data);
    else {
      startOnlinePresence(data);
      setOnlineStatus("¡Partida encontrada! ¡A jugar! Reloj de 3 minutos por jugador.");
    }
  }

  // ==========================================
  // 13. ACTUALIZACIONES EN TIEMPO REAL
  // ==========================================

  function subscribeToOnlineGame(gameId) {
    if (onlineSubscription) {
      supabaseClient.removeChannel(onlineSubscription);
      onlineSubscription = null;
    }
    onlineSubscription = supabaseClient
      .channel("online-game-" + gameId)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "online_games",
        filter: "id=eq." + gameId
      }, payload => {
        // La consulta periódica también sincroniza si Realtime no entrega eventos.
        syncOnlineRow(payload.new);

      })
      .subscribe();
  }

  // ==========================================
  // 14. GUARDAR MOVIMIENTOS Y RELOJ EN SUPABASE
  // ==========================================

  const originalMakeMove = makeMove;
  makeMove = function(from, to, promotion = "q") {
    if (mode === "online") {
      if (!game || !onlineGameId || onlineSaving || onlineGameEnding || onlineClockFinishing) return false;
      if (game.turn() !== onlinePlayerColor) {
        setOnlineStatus("Espera tu turno.");
        return false;
      }
      const beforeMove = getOnlineRemaining();
      const activeBefore = onlineClock.activeColor;
      if ((activeBefore === "w" && beforeMove.whiteMs <= 0) ||
          (activeBefore === "b" && beforeMove.blackMs <= 0)) {
        finishOnlineOnTime(activeBefore);
        return false;
      }
      const previousFen = game.fen();
      const moved = originalMakeMove(from, to, promotion);
      if (!moved) return false;
      const now = Date.now();
      const remaining = getOnlineRemaining(now);
      onlineClock.whiteMs = remaining.whiteMs;
      onlineClock.blackMs = remaining.blackMs;
      onlineClock.activeColor = game.turn();
      onlineClock.startedAt = now;
      updateOnlineClockDisplay();
      saveOnlinePosition(previousFen);
      return true;
    }
    return originalMakeMove(from, to, promotion);
  };

  async function saveOnlinePosition(previousFen) {
    if (!onlineGameId || !game || onlineSaving) return;
    const id = onlineGameId;
    onlineSaving = true;
    const now = Date.now();
    const remaining = getOnlineRemaining(now);
    const finished = game.game_over();
    if (finished) {
      const result = game.in_checkmate() ? (game.turn() === "w" ? "0-1" : "1-0") : "1/2-1/2";
      game.header("Result", result);
    }
    onlineClock.whiteMs = remaining.whiteMs;
    onlineClock.blackMs = remaining.blackMs;
    onlineClock.activeColor = game.turn();
    onlineClock.startedAt = finished ? null : now;
    try {
      const { data, error } = await supabaseClient.from("online_games").update({
        fen: game.fen(),
        pgn: game.pgn(),
        status: finished ? "finished" : "playing",
        white_time_ms: Math.floor(remaining.whiteMs),
        black_time_ms: Math.floor(remaining.blackMs),
        clock_started_at: finished ? null : new Date(now).toISOString(),
        active_color: game.turn(),
        clock_increment_ms: 0,
        updated_at: new Date().toISOString()
      }).eq("id", id).eq("status", "playing").eq("fen", previousFen).select("*").maybeSingle();
      if (error) throw error;
      onlineSaving = false;
      if (id !== onlineGameId) return;
      if (data) syncOnlineRow(data);
      else await checkOpponentPresence();
    } catch (error) {
      onlineSaving = false;
      console.error("Error guardando movimiento y reloj:", error);
      setOnlineStatus("No se pudo guardar el movimiento: " + backendError(error));
      if (id === onlineGameId) await checkOpponentPresence();
    } finally {
      onlineSaving = false;
    }
  }

  // ==========================================
  // 15. BOTONES DEL MENÚ EN LÍNEA
  // ==========================================

  function initializeOnlineMenu() {
    const onlineButton = $("onlineButton");
    if (onlineButton) {
      onlineButton.addEventListener("click", () => {
        prepareGameLink();
        showScreen(onlineMenu);
      });
    }
    if ($("copyGameLink")) $("copyGameLink").addEventListener("click", copyGameLink);
    if ($("findOpponent")) $("findOpponent").addEventListener("click", findOpponent);
    if ($("backFromOnline")) {
      $("backFromOnline").addEventListener("click", async () => {
        if (matchmakingBusy) return;
        if (matchmakingTimer !== null) {
          await endMatchmakingSearch(true);
          return;
        }
        matchmakingBusy = true;
        updateMatchmakingButtons();
        try {
          await leaveOnlineQueue();
          showScreen(menu);
          setOnlineStatus("¡Prepárate para encontrar un rival!");
        } finally {
          matchmakingBusy = false;
          updateMatchmakingButtons();
        }
      });
    }
  }

  // ==========================================
  // 16. VOLVER AL MENÚ
  // ==========================================

  async function backToMenu() {
    if (mode === "online" && onlineGameId && !onlineGameEnding) {
      await finishOnlineGame("abandonment", onlinePlayerColor);
      return;
    }
    stopClock();
    stopOnlinePresence();
    stopMatchmakingPolling();
    if (botTimer) {
      clearTimeout(botTimer);
      botTimer = null;
    }
    botThinking = false;
    if (mode === "online") {
      await leaveOnlineQueue();
      if (onlineSubscription) {
        await supabaseClient.removeChannel(onlineSubscription);
        onlineSubscription = null;
      }
      onlineGameId = null;
      onlinePlayerColor = null;
      onlineClockFinishing = false;
    }
    mode = "friend";
    selectedSquare = null;
    showClock(false);
    showOnlineResignButton(false);
    showScreen(menu);
  }

  // ==========================================
  // 17. INICIAR TODO
  // ==========================================

  async function initChessPlay() {
    menu = $("menu");
    eloMenu = $("eloMenu");
    settingsMenu = $("settingsMenu");
    gameScreen = $("gameScreen");
    onlineMenu = $("onlineMenu");
    game = new window.Chess();
    initializeMenuButtons();
    initializeSettings();
    initializeOnlineMenu();
    showScreen(menu);
    prepareGameLink();
    renderBoard();
    initializeVoting();
  }

  async function startWhenReady() {
    try {
      supabaseReady = connectSupabase();
      supabaseReady.catch(error => console.error("Supabase no disponible:", error));
      await loadChessLibrary();
      await initChessPlay();
    } catch (error) {
      console.error("Error iniciando CHESS PLAY:", error);
      showError("No se pudo iniciar CHESS PLAY. Revisa que las bibliotecas estén cargadas.");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startWhenReady);
  } else {
    startWhenReady();
  }
})();
