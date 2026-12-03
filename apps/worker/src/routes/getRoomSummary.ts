import type { Env } from "../lib/db";
import { jsonResponse } from "../lib/http";
import { getRoomByCode } from "../lib/rooms";
import { getSessionContext, touchSession } from "../lib/session";
import { filterSummaryForViewer } from "../lib/anonymity";

type ParticipantRow = {
  userId: string;
  nickname: string;
  interests_json: string;
};

type EventRow = {
  eventType: "pop" | "deep3_request";
  sourceUserId: string;
  targetUserId: string;
  interestId: string;
};

type StoredInterestRow = {
  interestId: string;
  text: string;
  level: "deep1" | "deep2" | "deep3";
};

type DirectedEdge = {
  sourceUserId: string;
  targetUserId: string;
  interestText: string;
  level: "deep1" | "deep2" | "deep3";
};

type SummaryItem =
  | { kind: "mutual"; level: string; interestText: string | null }
  | {
      kind: "oneWay";
      level: string;
      interestText: string | null;
      sourceUserId: string;
      targetUserId: string;
    };

function normalizeText(text: string) {
  return text.trim().toLowerCase();
}

export async function getRoomSummaryRoute(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/rooms\/([^/]+)\/summary$/);

    if (!match) {
      return jsonResponse({ ok: false, message: "Invalid path" }, 400);
    }

    const roomCode = match[1];
    const session = await getSessionContext(request, env);
    if (!session) {
      return jsonResponse({ ok: false, message: "Unauthorized" }, 401);
    }

    const room = await getRoomByCode(env, roomCode);
    if (!room) {
      return jsonResponse({ ok: false, message: "Room not found" }, 404);
    }

    if (session.roomId !== room.id) {
      return jsonResponse({ ok: false, message: "Session does not match room" }, 403);
    }

    if (room.status !== "finished") {
      return jsonResponse({ ok: false, message: "Room is not finished yet" }, 409);
    }

    const viewerUserId = session.userId;

    const participantsResult = await env.DB.prepare(
      `
      SELECT
        room_participants.user_id as userId,
        users.nickname as nickname,
        room_participants.interests_json as interests_json
      FROM room_participants
      INNER JOIN users ON users.id = room_participants.user_id
      WHERE room_participants.room_id = ?
      `
    )
      .bind(room.id)
      .all<ParticipantRow>();

    const participants = participantsResult.results ?? [];
    const nicknameByUserId = new Map(participants.map((p) => [p.userId, p.nickname]));
    const interestsByUserId = new Map(
      participants.map((p) => [
        p.userId,
        new Map(
          (JSON.parse(p.interests_json) as StoredInterestRow[]).map((interest) => [
            interest.interestId,
            interest,
          ])
        ),
      ])
    );

    const eventsResult = await env.DB.prepare(
      `
      SELECT
        event_type as eventType,
        source_user_id as sourceUserId,
        target_user_id as targetUserId,
        interest_id as interestId
      FROM room_events
      WHERE room_id = ?
        AND (
          (event_type = 'pop' AND status = 'completed')
          OR (event_type = 'deep3_request' AND status = 'accepted')
        )
      `
    )
      .bind(room.id)
      .all<EventRow>();

    const edges: DirectedEdge[] = [];

    for (const event of eventsResult.results ?? []) {
      const targetInterest = interestsByUserId.get(event.targetUserId)?.get(event.interestId);
      if (!targetInterest) continue;

      edges.push({
        sourceUserId: event.sourceUserId,
        targetUserId: event.targetUserId,
        interestText: targetInterest.text,
        level: targetInterest.level,
      });
    }

    // (source, target) 을 정렬한 쌍으로 묶는다.
    const pairKeys = new Map<string, [string, string]>();
    for (const edge of edges) {
      const [a, b] = [edge.sourceUserId, edge.targetUserId].sort();
      pairKeys.set(`${a}|${b}`, [a, b]);
    }

    const maskIfPrivate = (edge: DirectedEdge) => {
      const isDeep3 = edge.level === "deep3";
      const viewerIsParticipant =
        viewerUserId === edge.sourceUserId || viewerUserId === edge.targetUserId;

      return isDeep3 && !viewerIsParticipant ? null : edge.interestText;
    };

    // 누른 사람도 같은 글자의 관심사를 (비밀 취향이 아닌 단계로) 갖고 있는지 확인한다.
    // 비밀 취향은 허락 없이 상대에게 드러나면 안 되므로 자동 매칭에서 뺀다.
    const sharesOpenly = (edge: DirectedEdge) =>
      Array.from(interestsByUserId.get(edge.sourceUserId)?.values() ?? []).some(
        (interest) =>
          interest.level !== "deep3" && normalizeText(interest.text) === normalizeText(edge.interestText)
      );

    const pairs = Array.from(pairKeys.entries()).map(([key, [idA, idB]]) => {
      const pairEdges = edges.filter(
        (e) =>
          (e.sourceUserId === idA && e.targetUserId === idB) ||
          (e.sourceUserId === idB && e.targetUserId === idA)
      );

      // mutual: 한 명만 눌러도 둘의 글자가 같으면, 또는 서로가 같은 글자를 눌렀으면.
      const isMutual = (edge: DirectedEdge) =>
        sharesOpenly(edge) ||
        pairEdges.some(
          (other) =>
            other.sourceUserId === edge.targetUserId &&
            normalizeText(other.interestText) === normalizeText(edge.interestText)
        );

      const items: SummaryItem[] = [];
      const addedMutual = new Set<string>();

      for (const edge of pairEdges) {
        if (!isMutual(edge)) {
          items.push({
            kind: "oneWay",
            level: edge.level,
            interestText: maskIfPrivate(edge),
            sourceUserId: edge.sourceUserId,
            targetUserId: edge.targetUserId,
          });
          continue;
        }

        const normalized = normalizeText(edge.interestText);
        if (addedMutual.has(normalized)) continue;
        addedMutual.add(normalized);
        items.push({ kind: "mutual", level: edge.level, interestText: maskIfPrivate(edge) });
      }

      return {
        userAId: idA,
        userAName: nicknameByUserId.get(idA) ?? "알 수 없음",
        userBId: idB,
        userBName: nicknameByUserId.get(idB) ?? "알 수 없음",
        items,
        key,
      };
    });

    await touchSession(env, session.sessionId, new Date().toISOString());

    // 요약은 "나와 관심사가 같은 사람"만 보여준다.
    // 다른 사람들끼리의 매칭과, 겹치지 않는 관심사에 대한 반응(oneWay)은 서버에서 제외한다.
    return jsonResponse({
      ok: true,
      pairs: filterSummaryForViewer(
        pairs.map(({ key: _key, ...pair }) => pair),
        viewerUserId
      ),
    });
  } catch (error) {
    console.error(error);
    return jsonResponse({ ok: false, message: "Internal error" }, 500);
  }
}
