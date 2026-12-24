import { ArtifactKindIcon } from "@/components/artifacts/artifact-card";
import { CompassIcon, FlagIcon, GridIcon, InboxIcon, PinOffIcon, PlusIcon } from "@/components/icons";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { type Room } from "matrix-js-sdk";
import { useRef, useState } from "react";
import { Link, useLocation, useMatch, useSearchParams } from "react-router-dom";
import { pinKey } from "@/events/fabrium-artifact-pins";
import { artifactPath } from "@/lib/matrix/permalinks";
import type { ArtifactPin } from "@/model/types";
import {
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useDirectRooms } from "../../../hooks/use-direct-rooms";
import { useFavoriteRooms } from "../../../hooks/use-favorite-rooms";
import { useInboxNeedsActionCount } from "../../../hooks/use-inbox";
import { useMyPowerLevel } from "../../../hooks/use-my-power-level";
import { toggleArtifactPin, usePinnedArtifacts } from "../../../hooks/use-pinned-artifacts";
import { useRoomList } from "../../../hooks/use-room-list";
import { useRoomsLoaded } from "../../../hooks/use-rooms-loaded";
import { useSectionUnread } from "../../../hooks/use-section-unread";
import { useSpaceChildren } from "../../../hooks/use-space-children";
import { useWorkforce } from "../../../hooks/use-workforce";
import { BrowseRoomsDialog } from "../../dialogs/browse-rooms";
import { CreateDmDialog } from "../../dialogs/create-dm";
import { CreateRoomDialog } from "../../dialogs/create-room";
import { InvitesSection } from "./invites-section";
import { MoreUnreadButton, useUnreadOverflow } from "./more-unread-button";
import { RoomRow } from "./room-row";
import type { Scope } from "./scope";
import { SECTION_ICON_BUTTON_CLASS, Section } from "./section";
import { UnreadBadge } from "./unread-badge";

interface SidebarProps {
  scope: Scope;
  workforceSpaceId: string | null;
}

/** A subspace's own joined room children, one collapsible Section, depth bounded at one level. */
function SubspaceSection({ room, isAgent }: { room: Room; isAgent: (userId: string) => boolean }) {
  const children = useSpaceChildren(room.roomId).filter((r) => !r.isSpaceRoom());
  const unread = useSectionUnread(children);
  return (
    <Section
      title={room.name || room.roomId}
      storageKey={`section:${room.roomId}`}
      action={<UnreadBadge total={unread.total} highlight={unread.highlight} />}
    >
      {children.map((r) => (
        <RoomRow key={r.roomId} room={r} isAgent={isAgent} />
      ))}
    </Section>
  );
}

// Three links, then two sections: null is a section title.
const SKELETON_ROWS = ["w-16", "w-20", "w-14", null, "w-28", "w-20", "w-32", "w-24", null, "w-24", "w-28", "w-20"];

/** The room list's shape while the rooms load: the list then arrives whole, not row by row. */
function SidebarSkeleton() {
  return (
    <SidebarContent aria-busy="true" aria-label="Loading rooms" role="status" className="gap-0 px-2 pt-1">
      {SKELETON_ROWS.map((width, i) =>
        width === null ? (
          <Skeleton key={i} className="mt-5 mb-2 ml-2 h-3 w-14 bg-sidebar-accent" />
        ) : (
          <div key={i} className="flex h-8 items-center gap-2 px-2">
            <Skeleton className="size-4 shrink-0 bg-sidebar-accent" />
            <Skeleton className={cn("h-3.5 bg-sidebar-accent", width)} />
          </div>
        ),
      )}
    </SidebarContent>
  );
}

/** The room list; while the rooms load, its skeleton. */
export function Sidebar(props: SidebarProps) {
  // Two components, not an early return: the list's hooks watch its scroller, which has to exist when they mount.
  return useRoomsLoaded() ? <SidebarRooms {...props} /> : <SidebarSkeleton />;
}

function PinnedArtifactRow({ pin }: { pin: ArtifactPin }) {
  const [params] = useSearchParams();
  const isActive =
    useMatch("/room/:roomId")?.params.roomId === pin.roomId &&
    params.get("thread") === pin.threadId &&
    params.get("artifact") === pin.identifier;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SidebarMenuItem>
          <SidebarMenuButton asChild isActive={isActive}>
            <Link to={artifactPath(pin.roomId, pin.threadId, pin.identifier)}>
              <ArtifactKindIcon kind={pin.kind} />
              <span className="min-w-0 flex-1 truncate">{pin.title}</span>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => void toggleArtifactPin(pin)}>
          <PinOffIcon />
          Unpin from sidebar
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function SidebarRooms({ scope, workforceSpaceId }: SidebarProps) {
  const spaceId = scope.kind === "space" ? scope.spaceId : "";
  const { pathname } = useLocation();
  const favorites = useFavoriteRooms();
  const pins = usePinnedArtifacts();
  const dms = useDirectRooms();
  const spaceChildren = useSpaceChildren(spaceId);
  const allRooms = useRoomList();
  const myPL = useMyPowerLevel(spaceId);
  const canCreateRoom = scope.kind === "space" && myPL.canSendStateEvent("m.space.child");
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [createDmOpen, setCreateDmOpen] = useState(false);
  const { isAgent } = useWorkforce(workforceSpaceId ?? "");
  const needsAction = useInboxNeedsActionCount(workforceSpaceId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { overflow, scrollTo } = useUnreadOverflow(scrollRef);

  // First-claim ordering: Favorites → DMs → Rooms.
  const claimed = new Set<string>();
  const claim = (rooms: Room[]) => {
    const out: Room[] = [];
    for (const r of rooms) {
      if (claimed.has(r.roomId)) continue;
      claimed.add(r.roomId);
      out.push(r);
    }
    return out;
  };
  const subspaces = spaceChildren.filter((r) => r.isSpaceRoom());
  // This is the bug fix — the space branch used to pass subspaces through as room rows.
  const roomSource =
    scope.kind === "space"
      ? spaceChildren.filter((r) => !r.isSpaceRoom())
      : allRooms.filter((r) => !r.isSpaceRoom());
  const favList = claim(favorites);
  const dmList = claim(dms);
  const roomList = claim(roomSource);

  const favUnread = useSectionUnread(favList);
  const dmUnread = useSectionUnread(dmList);
  const roomUnread = useSectionUnread(roomList);

  const dmIds = new Set(dms.map((r) => r.roomId));
  const row = (r: Room) => <RoomRow key={r.roomId} room={r} isDm={dmIds.has(r.roomId)} isAgent={isAgent} />;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {overflow.above.count > 0 ? (
        <MoreUnreadButton
          count={overflow.above.count}
          emphasis={overflow.above.highlight ? "primary" : "default"}
          onClick={() => scrollTo("top")}
          position="top"
        />
      ) : null}
      <SidebarContent ref={scrollRef} className="gap-0 overscroll-none pt-1">
        <SidebarMenu className="px-2 pb-1">
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={pathname === "/inbox"}>
              <Link to="/inbox">
                <InboxIcon aria-hidden />
                <span className="flex-1">Inbox</span>
                <UnreadBadge total={needsAction} highlight={needsAction} />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={pathname.startsWith("/artifacts")}>
              <Link to="/artifacts">
                <GridIcon aria-hidden />
                <span>Artifacts</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {scope.kind === "space" ? (
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/"}>
                <Link to="/">
                  <FlagIcon aria-hidden />
                  <span>Lobby</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
        <InvitesSection />
        {pins.length > 0 ? (
          <Section title="Pinned" storageKey="section:pinned-artifacts">
            {pins.map((pin) => (
              <PinnedArtifactRow key={pinKey(pin)} pin={pin} />
            ))}
          </Section>
        ) : null}
        <Section
          title="Favorites"
          action={<UnreadBadge total={favUnread.total} highlight={favUnread.highlight} />}
        >
          {favList.map(row)}
        </Section>
        <Section
          title="Rooms"
          action={
            <>
              <UnreadBadge total={roomUnread.total} highlight={roomUnread.highlight} />
              {scope.kind === "space" ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="browse rooms"
                      onClick={() => setBrowseOpen(true)}
                      className={SECTION_ICON_BUTTON_CLASS}
                    >
                      <CompassIcon />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Browse rooms</TooltipContent>
                </Tooltip>
              ) : null}
              {canCreateRoom ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="add room"
                      onClick={() => setCreateRoomOpen(true)}
                      className={SECTION_ICON_BUTTON_CLASS}
                    >
                      <PlusIcon />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Create room</TooltipContent>
                </Tooltip>
              ) : null}
            </>
          }
        >
          {roomList.map(row)}
        </Section>
        {subspaces.map((r) => (
          <SubspaceSection key={r.roomId} room={r} isAgent={isAgent} />
        ))}
        <Section
          title="DMs"
          defaultExpanded={false}
          action={
            <>
              <UnreadBadge total={dmUnread.total} highlight={dmUnread.highlight} />
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="start dm"
                    onClick={() => setCreateDmOpen(true)}
                    className={SECTION_ICON_BUTTON_CLASS}
                  >
                    <PlusIcon />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Start a direct message</TooltipContent>
              </Tooltip>
            </>
          }
        >
          {dmList.map(row)}
        </Section>
      </SidebarContent>
      {overflow.below.count > 0 ? (
        <MoreUnreadButton
          count={overflow.below.count}
          emphasis={overflow.below.highlight ? "primary" : "default"}
          onClick={() => scrollTo("bottom")}
          position="bottom"
        />
      ) : null}
      {scope.kind === "space" ? (
        <>
          <CreateRoomDialog
            open={createRoomOpen}
            spaceId={scope.spaceId}
            onOpenChange={setCreateRoomOpen}
          />
          <BrowseRoomsDialog open={browseOpen} spaceId={scope.spaceId} onOpenChange={setBrowseOpen} />
        </>
      ) : null}
      {workforceSpaceId ? (
        <CreateDmDialog
          open={createDmOpen}
          spaceId={workforceSpaceId}
          onOpenChange={setCreateDmOpen}
        />
      ) : null}
    </div>
  );
}
