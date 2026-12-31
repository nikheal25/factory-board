import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react";
import { useId, useState } from "react";

import { useProjects } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

/**
 * R14: asks for the location a Sub-canvas is to be used at, when it is used at another location
 * and when it is imported. A location is one of T3 Code's projects, as it is for a Box (R4).
 */
export function BoardLocationDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly onChoose: (location: ProjectId) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [location, setLocation] = useState<ProjectId | null>(null);
  const projects = useProjects().filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const project = projects.find((candidate) => candidate.id === location) ?? null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (location === null) return;
            props.onChoose(location);
            props.onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            <DialogDescription>{props.description}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${formId}-location`}>
                <T>Location</T>
              </Label>
              <Select<ProjectId | null> value={location} onValueChange={setLocation}>
                <SelectTrigger id={`${formId}-location`} size="sm">
                  <SelectValue>
                    {project === null ? (
                      <span className="text-muted-foreground">
                        <T>Choose a project</T>
                      </span>
                    ) : (
                      <span dir={textDirection(project.title)}>{project.title}</span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      <span dir={textDirection(candidate.title)}>{candidate.title}</span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={location === null}>
              {props.confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
