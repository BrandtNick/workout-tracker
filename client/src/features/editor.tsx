import React from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Box, Checkbox, Flex, Heading, HStack, IconButton, Input, Menu, MenuButton, MenuItem, MenuList, Modal, ModalBody, ModalCloseButton,
  ModalContent, ModalHeader, ModalOverlay, Select, SimpleGrid, Spinner, Text, Textarea,
  useDisclosure, VStack,
} from '@chakra-ui/react';
import {ArrowDown, ArrowLeft, ArrowUp, Copy, MoreVertical, Pause, Play, Plus, Trash2, X} from 'react-feather';
import {Activity, activityNames, Exercise, localInputDate, makeWorkout, navigate, Profile, request, TemplateSuggestion, Workout, WorkoutPage, WorkoutPlan, WorkoutTemplate} from './api';
import {Action, ErrorNotice, Field, Page, Quiet} from './ui';
import {tones} from './palette';
import {useFeedback} from './feedback';

const useRestTimer = () => {
  const [remaining, setRemaining] = React.useState(0);
  const [deadline, setDeadline] = React.useState<number | null>(null);
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    if (!deadline) return;
    const update = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) setDeadline(null);
    };
    update();
    const interval = window.setInterval(update, 250);
    return () => window.clearInterval(interval);
  }, [deadline]);
  return {
    remaining, visible, running: deadline !== null,
    start: () => {setRemaining(90); setDeadline(Date.now() + 90000); setVisible(true);},
    toggle: () => setDeadline(deadline ? null : Date.now() + (remaining || 90) * 1000),
    dismiss: () => {setVisible(false); setDeadline(null); setRemaining(0);},
  };
};

export const WorkoutEditor = ({id, type, user}: {id?: string; type?: 'strength' | 'cardio'; user: Profile}) => {
  const query = useQuery({queryKey: ['workout', id], queryFn: () => request<Workout>(`/workouts/${id}`), enabled: Boolean(id)});
  if (id && query.isLoading) return <Page narrow><Spinner /></Page>;
  if (id && (query.isError || !query.data)) return <Page><ErrorNotice error={query.error} /><Quiet onClick={() => navigate('/workouts')}>Back</Quiet></Page>;
  const initial = id ? query.data! : makeWorkout(type || 'strength');
  return <EditorForm key={`${user._id}:${id || type}`} initial={initial} user={user} />;
};

export const TemplateEditor = ({id, fromWorkoutId, type, user}: {id?: string; fromWorkoutId?: string; type?: 'strength' | 'cardio'; user: Profile}) => {
  const query = useQuery({queryKey: [id ? 'template' : 'template-plan', id || fromWorkoutId],
    queryFn: () => request<WorkoutTemplate | TemplateSuggestion>(id ? `/templates/${id}` : `/workouts/${fromWorkoutId}/template-plan`), enabled: Boolean(id || fromWorkoutId)});
  if ((id || fromWorkoutId) && query.isLoading) return <Page narrow><Spinner /></Page>;
  if ((id || fromWorkoutId) && (query.isError || !query.data)) return <Page><ErrorNotice error={query.error} /><Quiet onClick={() => navigate('/templates')}>Back to templates</Quiet></Page>;
  const initial: Workout = query.data
    ? {...query.data.plan, title: query.data.name, status: 'draft', startedAt: new Date().toISOString(),
      ...('_id' in query.data ? {updatedAt: query.data.updatedAt} : {})}
    : makeWorkout(type || 'strength');
  return <EditorForm key={`${user._id}:template:${id || fromWorkoutId || type}`} initial={initial} user={user} templateContext={{id, fromWorkoutId}} />;
};

const EditorForm = ({initial, user, templateContext}: {initial: Workout; user: Profile; templateContext?: {id?: string; fromWorkoutId?: string}}) => {
  const templateMode = Boolean(templateContext);
  const returnRoute = templateMode ? templateContext?.fromWorkoutId ? `/workouts/${templateContext.fromWorkoutId}` : '/templates' : initial._id ? `/workouts/${initial._id}` : '/workouts/new';
  const draftIdentity = templateMode ? `template:${templateContext?.id || (templateContext?.fromWorkoutId ? `from-${templateContext.fromWorkoutId}` : `new-${initial.type}`)}` : initial._id || `new-${initial.type}`;
  const storageKey = `workout-tracker:draft:${user._id}:${draftIdentity}`;
  const [draft, setDraft] = React.useState<Workout>(() => {
    try {
      const local = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (local?.workout?.type === initial.type && local.savedAt > (Date.parse(initial.updatedAt || '') || 0)
        && (initial.type !== 'strength' || Array.isArray(local.workout.exercises))) return local.workout;
    } catch { /* An invalid local draft should never prevent opening the editor. */ }
    return initial;
  });
  const [storageStatus, setStorageStatus] = React.useState('Saving draft on this device…');
  const [notesVisible, setNotesVisible] = React.useState(Boolean(draft.notes));
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const picker = useDisclosure();
  const queryClient = useQueryClient();
  const toast = useFeedback();
  const rest = useRestTimer();
  const exercises = useQuery({queryKey: ['exercises'], queryFn: () => request<string[]>('/exercises'), enabled: draft.type === 'strength'});
  const previous = useQuery({queryKey: ['workouts', 'previous-strength'], queryFn: () => request<WorkoutPage>('/workouts?type=strength&status=completed&limit=100'), enabled: draft.type === 'strength'});
  React.useEffect(() => {
    const timeout = window.setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify({savedAt: Date.now(), workout: draft}));
        setStorageStatus(templateMode ? 'Template draft saved on this device' : 'Draft saved on this device');
      } catch {setStorageStatus(`Local saving unavailable — use ${templateMode ? 'Save template' : 'Save draft'} to save to your account`);}
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [draft, storageKey, templateMode]);

  const save = useMutation<Workout | WorkoutTemplate, Error, 'draft' | 'completed'>({mutationFn: (status) => {
    setError(null);
    if (templateMode) {
      if (draft.type === 'strength' && (!draft.exercises.length || draft.exercises.some(e => !e.sets.length))) {
        throw new Error('Add at least one exercise, with at least one planned set per exercise.');
      }
      const plan: WorkoutPlan = draft.type === 'strength'
        ? {title: draft.title, notes: draft.notes, type: 'strength', exercises: draft.exercises}
        : {title: draft.title, notes: draft.notes, type: 'cardio', activity: draft.activity, durationSeconds: draft.durationSeconds, distanceKm: draft.distanceKm, drills: draft.drills};
      return request<WorkoutTemplate>(templateContext?.id ? `/templates/${templateContext.id}` : '/templates', templateContext?.id ? 'PUT' : 'POST', {name: draft.title, plan});
    }
    const body = {...draft, status};
    if (body.type === 'cardio' && body.durationSeconds === 0 && (body.activity === 'conditioning' || body.distanceKm)) body.durationSeconds = null;
    return request<Workout>(initial._id ? `/workouts/${initial._id}` : '/workouts', initial._id ? 'PUT' : 'POST', body);
  }, onSuccess: async (result) => {
    try {localStorage.removeItem(storageKey);} catch { /* Saving to the account still succeeds if storage is blocked. */ }
    if (templateMode) {
      await queryClient.invalidateQueries({queryKey: ['templates']});
      if (templateContext?.id) await queryClient.invalidateQueries({queryKey: ['template', templateContext.id]});
      toast({title: 'Template saved', status: 'success'});
      navigate('/templates');
      return;
    }
    const workout = result as Workout;
    await queryClient.invalidateQueries();
    toast({title: workout.status === 'completed' ? 'Workout completed' : 'Draft saved to your account', status: 'success', duration: 3000});
    navigate(`/workouts/${workout._id}`);
  }});

  const lastExercise = (name: string): Exercise | undefined => {
    for (const workout of previous.data?.items || []) {
      if (workout._id === initial._id || workout.type !== 'strength') continue;
      const found = workout.exercises.find(e => e.name.toLowerCase() === name.toLowerCase());
      if (found) return found;
    }
  };
  const updateExercises = (update: (items: Exercise[]) => Exercise[]) => {
    setDraft(current => current.type === 'strength' ? {...current, exercises: update(current.exercises)} : current);
  };
  const addExercise = (name: string) => {
    const last = lastExercise(name);
    const sets = last?.sets.filter(s => s.completed).map(s => ({...s, completed: false}));
    updateExercises(items => [...items, {name, notes: '', sets: sets?.length ? sets : [{weight: 0, reps: 8, completed: false}]}]);
    picker.onClose(); setSearch('');
  };
  const createExercise = useMutation({mutationFn: () => request<{name: string}>('/exercises', 'POST', {name: search.trim()}), onSuccess: ({name}) => {
    queryClient.invalidateQueries({queryKey: ['exercises']}); addExercise(name);
  }});
  const modifyExercise = (index: number, update: (exercise: Exercise) => Exercise) => updateExercises(items => items.map((e, i) => i === index ? update(e) : e));
  const moveExercise = (index: number, direction: number) => updateExercises(items => {
    const next = [...items];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    return next;
  });
  const cardioMetric = draft.type === 'cardio' && draft.distanceKm && draft.durationSeconds !== null && draft.durationSeconds > 0
    ? draft.activity === 'bike'
      ? `Average speed ${(draft.distanceKm / (draft.durationSeconds / 3600)).toFixed(1)} km/h`
      : (() => {const pace = Math.round(draft.durationSeconds / draft.distanceKm!); return `Average pace ${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, '0')} min/km`;})()
    : null;

  return <Page narrow>
    <Flex align='center' gap='3' mb='6'>
      <IconButton aria-label={templateMode ? 'Back from template editor' : 'Back to workouts'} icon={<ArrowLeft />} variant='ghost' onClick={() => navigate(returnRoute)} />
      <Box flex='1'><Heading size='lg'>{templateMode ? templateContext?.id ? 'Edit template' : 'New template' : draft.type === 'strength' ? 'Strength workout' : 'Add cardio'}</Heading>
        <Text color={tones.muted} fontSize='xs' mt='1' role='status'>{storageStatus}</Text></Box>
    </Flex>
    <VStack align='stretch' spacing='6'>
      <Field label={templateMode ? 'Template name' : 'Workout name'} value={draft.title} maxLength={100} onChange={event => setDraft({...draft, title: event.target.value})} />
      {templateMode ? <Text color={tones.muted} fontSize='sm'>Set your planned routine here. Starting it creates a fresh session with all sets unchecked; editing a session never changes this template.</Text> : <>
      <Field label='Date & time' type='datetime-local' value={localInputDate(draft.startedAt)} onChange={event => {
        if (event.target.value && !Number.isNaN(new Date(event.target.value).getTime())) setDraft({...draft, startedAt: new Date(event.target.value).toISOString()});
      }} />
      <Text color={tones.muted} fontSize='xs' mt='-4'>Entered in your device’s timezone. Streak days use {user.timezone}.</Text>
      </>}
    </VStack>
    {draft.type === 'strength' ? <Box mt='7'>
      {draft.exercises.map((exercise, exerciseIndex) => {
        const previousExercise = lastExercise(exercise.name);
        const previousSets = previousExercise?.sets.filter(s => s.completed) || [];
        const samePreviousSets = previousSets.length > 1 && previousSets.every(s => s.weight === previousSets[0].weight && s.reps === previousSets[0].reps);
        const previousSummary = (samePreviousSets ? previousSets.slice(0, 1) : previousSets)
          .map(s => `${s.weight === null ? 'Load not recorded' : `${s.weight} kg`} × ${s.reps} reps`).join(' · ');
        const completedSets = exercise.sets.filter(s => s.completed).length;
        const columns = templateMode ? '32px minmax(0, 1fr) minmax(0, 1fr) 32px' : '32px minmax(0, 1fr) minmax(0, 1fr) 44px 32px';
        return <Box as='section' aria-label={`${exercise.name} exercise`} key={exerciseIndex} borderTop='1px solid' borderColor={tones.border} py='6'>
          <Flex justify='space-between' align='flex-start' gap='2'>
            <Flex gap='3' align='baseline' minW='0'>
              <Text color={tones.blue} fontWeight='semibold' fontSize='sm'>{String(exerciseIndex + 1).padStart(2, '0')}</Text>
              <Box minW='0'>
                <Heading size='md' color={tones.heading} overflowWrap='anywhere'>{exercise.name}</Heading>
                <Text color={!templateMode && completedSets === exercise.sets.length ? tones.blue : tones.label} fontSize='sm' mt='1'>
                  {templateMode ? `${exercise.sets.length} planned ${exercise.sets.length === 1 ? 'set' : 'sets'}` : `${completedSets} of ${exercise.sets.length} sets done`}
                </Text>
              </Box>
            </Flex>
            <Menu placement='bottom-end'>
              <MenuButton as={IconButton} aria-label={`Options for ${exercise.name}`} icon={<MoreVertical size={18} />} variant='ghost' minW='44px' height='44px' color={tones.label} flexShrink='0' />
              <MenuList bg='#0e2436' borderColor={tones.border} borderRadius='4px'>
                <MenuItem icon={<ArrowUp size={16} />} minH='44px' bg='transparent' isDisabled={exerciseIndex === 0} onClick={() => moveExercise(exerciseIndex, -1)}>Move up</MenuItem>
                <MenuItem icon={<ArrowDown size={16} />} minH='44px' bg='transparent' isDisabled={exerciseIndex === draft.exercises.length - 1} onClick={() => moveExercise(exerciseIndex, 1)}>Move down</MenuItem>
                <MenuItem icon={<Trash2 size={16} />} minH='44px' bg='transparent' onClick={() => updateExercises(items => items.filter((_, i) => i !== exerciseIndex))}>Remove exercise</MenuItem>
              </MenuList>
            </Menu>
          </Flex>
          {previousExercise && <Box mt='4' fontSize='sm'>
            <Text color={tones.muted} fontSize='xs' mb='1'>PREVIOUS SESSION</Text>
            <Text color={tones.date}>{samePreviousSets ? `${previousSets.length} sets · ` : ''}{previousSummary || 'See original session notes'}</Text>
          </Box>}
          <Box display='grid' gridTemplateColumns={columns} gap='2' color={tones.label} fontSize='xs' mt='5' mb='1' alignItems='center' textAlign='center'>
            <Text>Set</Text><Text>Weight <Box as='span' color={tones.muted}>(kg)</Box></Text><Text>Reps</Text>{!templateMode && <Text>Done</Text>}<Box />
          </Box>
          {exercise.sets.map((set, setIndex) => <Box key={setIndex} role='group' aria-label={`${exercise.name} set ${setIndex + 1}`}
            display='grid' gridTemplateColumns={columns} gap='2' alignItems='center' py='2'
            bg={!templateMode && set.completed ? 'rgba(90,158,208,0.07)' : 'transparent'}>
              <Text color={!templateMode && set.completed ? tones.blue : tones.label} fontWeight='semibold' textAlign='center'>{setIndex + 1}</Text>
              <Input aria-label={`${exercise.name} set ${setIndex + 1} weight`} type='number' min='0' max='1500' step='0.5' inputMode='decimal'
                variant='flushed' focusBorderColor={tones.blue} borderColor='rgba(90,158,208,0.45)' height='44px' color='whiteAlpha.900' fontSize='lg' fontWeight='semibold' textAlign='center' minW='0'
                _placeholder={{color: tones.muted, fontSize: 'xs', fontWeight: 'normal'}} value={set.weight ?? ''} placeholder='Unknown' onChange={event => {
                  const weight = event.target.value === '' ? null : Number(event.target.value);
                  modifyExercise(exerciseIndex, e => ({...e, sets: e.sets.map((s, i) => i === setIndex ? {...s, weight} : s)}));
                }} />
              <Input aria-label={`${exercise.name} set ${setIndex + 1} reps`} type='number' min='1' max='10000' step='1' inputMode='numeric'
                variant='flushed' focusBorderColor={tones.blue} borderColor='rgba(90,158,208,0.45)' height='44px' color='whiteAlpha.900' fontSize='lg' fontWeight='semibold' textAlign='center' minW='0' value={set.reps} onChange={event => {
                  const reps = Number(event.target.value);
                  modifyExercise(exerciseIndex, e => ({...e, sets: e.sets.map((s, i) => i === setIndex ? {...s, reps} : s)}));
                }} />
              {!templateMode && <Checkbox aria-label={`Complete ${exercise.name} set ${setIndex + 1}`} size='lg' width='44px' height='44px' justifyContent='center'
                sx={{'.chakra-checkbox__control': {borderColor: tones.muted, borderRadius: '3px', _checked: {bg: tones.blue, borderColor: tones.blue, color: '#0e2436', _hover: {bg: tones.blue, borderColor: tones.blue}}}}}
                isChecked={set.completed} onChange={event => {
                const completed = event.target.checked;
                modifyExercise(exerciseIndex, e => ({...e, sets: e.sets.map((s, i) => i === setIndex ? {...s, completed} : s)}));
                if (completed) rest.start();
              }} />}
              <IconButton aria-label={`Remove ${exercise.name} set ${setIndex + 1}`} icon={<X size={16} />} width='32px' minW='32px' height='44px' color={tones.muted} variant='ghost' isDisabled={exercise.sets.length === 1}
                onClick={() => modifyExercise(exerciseIndex, e => ({...e, sets: e.sets.filter((_, i) => i !== setIndex)}))} />
          </Box>)}
          <Flex justify='space-between' gap='2' mt='3' wrap='wrap'>
            <Quiet px='0' leftIcon={<Plus size={16} />} onClick={() => modifyExercise(exerciseIndex, e => ({...e, sets: [...e.sets, {...(e.sets[e.sets.length - 1] || {weight: 0, reps: 8}), completed: false}]}))}>Add set</Quiet>
            <Quiet size='sm' leftIcon={<Copy size={14} />} isDisabled={!previousSets.length} onClick={() => modifyExercise(exerciseIndex, e => ({...e, sets: previousSets.map(s => ({...s, completed: false}))}))}>Copy previous sets</Quiet>
          </Flex>
        </Box>;
      })}
      {draft.exercises.length === 0 && <Text color={tones.muted} my='6'>Add your first exercise. You can use the library or name your own.</Text>}
      <Quiet px='0' leftIcon={<Plus size={18} />} onClick={picker.onOpen}>Add exercise</Quiet>
    </Box> : <Box mt='7'>
      <Select aria-label='Cardio activity' value={draft.activity} borderColor={tones.border} borderRadius='4px' size='lg' onChange={event => {
        const activity = event.target.value as Activity;
        setDraft({...draft, activity, title: draft.title === activityNames[draft.activity] ? activityNames[activity] : draft.title});
      }}>{Object.entries(activityNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select>
      {draft.activity === 'conditioning' && <Text color={tones.muted} mt='4' fontSize='sm'>Describe your drills, reps or rounds in the notes. Duration is optional when circuit details are recorded.</Text>}
      <SimpleGrid columns={2} gap='6' mt='7'>
        <Field label='Duration · minutes' type='number' min='0' max='10080' inputMode='numeric' value={draft.durationSeconds === null ? '' : Math.floor(draft.durationSeconds / 60)} placeholder='Not recorded' onChange={event => setDraft({...draft, durationSeconds: event.target.value === '' ? null : Number(event.target.value) * 60 + (draft.durationSeconds ?? 0) % 60})} />
        <Field label='Seconds' type='number' min='0' max='59' inputMode='numeric' value={draft.durationSeconds === null ? '' : draft.durationSeconds % 60} onChange={event => {
          const seconds = Math.min(59, Math.max(0, Number(event.target.value)));
          setDraft({...draft, durationSeconds: event.target.value === '' && draft.durationSeconds === null ? null : Math.floor((draft.durationSeconds ?? 0) / 60) * 60 + seconds});
        }} />
      </SimpleGrid>
      <Box mt='7'><Field label='Distance · km (optional)' type='number' min='0.01' step='0.1' max='10000' inputMode='decimal' value={draft.distanceKm ?? ''}
        placeholder='Leave blank for time only' onChange={event => setDraft({...draft, distanceKm: event.target.value === '' ? undefined : Number(event.target.value)})} /></Box>
      {cardioMetric && <Text mt='4' color={tones.date}>{cardioMetric}</Text>}
    </Box>}
    <Box mt='6'>
      {notesVisible || (draft.type === 'cardio' && draft.activity === 'conditioning') ? <Box><Text color={tones.label} fontSize='xs' mb='2'>{draft.type === 'cardio' && draft.activity === 'conditioning' ? 'CIRCUIT DETAILS' : 'NOTES'}</Text><Textarea aria-label='Workout notes' value={draft.notes} maxLength={2000} placeholder='Drills, rounds, reps or timing — use the notation that works for you.' borderColor={tones.border} borderRadius='4px' onChange={event => setDraft({...draft, notes: event.target.value})} /></Box>
        : <Quiet px='0' leftIcon={<Plus size={16} />} onClick={() => setNotesVisible(true)}>Add a note</Quiet>}
    </Box>
    {(error || save.isError) && <ErrorNotice error={error ? new Error(error) : save.error} />}
    <Box position='sticky' bottom='0' bg='#0e2436' pt='4' pb='max(16px, env(safe-area-inset-bottom))' mt='7' borderTop='1px solid' borderColor={tones.border} zIndex='2'>
      {!templateMode && rest.visible && <Flex justify='space-between' align='center' color={tones.date} mb='3'>
        <Text fontSize='sm'>Rest <Box as='span' fontWeight='bold' ml='3'>{Math.floor(rest.remaining / 60)}:{String(rest.remaining % 60).padStart(2, '0')}</Box></Text>
        <HStack><IconButton aria-label={rest.running ? 'Pause rest timer' : 'Resume rest timer'} icon={rest.running ? <Pause size={16} /> : <Play size={16} />} size='sm' variant='ghost' onClick={rest.toggle} />
          <IconButton aria-label='Dismiss rest timer' icon={<X size={16} />} size='sm' variant='ghost' onClick={rest.dismiss} /></HStack>
      </Flex>}
      <Flex gap='3'>
        {!templateMode && <Quiet flex='1' isDisabled={save.isPending} onClick={() => save.mutate('draft')}>Save draft</Quiet>}
        <Action flex='2' isLoading={save.isPending} onClick={() => save.mutate(templateMode ? 'draft' : 'completed')}>{templateMode ? 'Save template' : initial.status === 'completed' ? 'Save changes' : draft.type === 'strength' ? 'Finish workout' : 'Save workout'}</Action>
      </Flex>
      <Quiet width='100%' fontSize='xs' mt='1' onClick={() => {
        if (window.confirm('Discard changes saved on this device? Any previously saved account version will remain.')) {
          try {localStorage.removeItem(storageKey);} catch { /* Storage may be unavailable in private browser modes. */ }
          navigate(templateMode ? returnRoute : initial._id ? `/workouts/${initial._id}` : '/workouts');
        }
      }}>Discard local changes</Quiet>
    </Box>
    <Modal isOpen={picker.isOpen} onClose={picker.onClose} scrollBehavior='inside' size='lg'>
      <ModalOverlay /><ModalContent bg='#0e2436' borderRadius='4px' mx='3' border='1px solid' borderColor={tones.border}>
        <ModalHeader>Add exercise</ModalHeader><ModalCloseButton />
        <ModalBody pb='6'>
          <Field label='Search or name an exercise' value={search} onChange={event => setSearch(event.target.value)} autoFocus />
          {exercises.isLoading && <Spinner mt='4' />}
          {exercises.isError && <ErrorNotice error={exercises.error} />}
          <VStack align='stretch' spacing='0' mt='4'>
            {exercises.data?.filter(name => name.toLowerCase().includes(search.toLowerCase())).map(name => <Quiet key={name} justifyContent='flex-start' onClick={() => addExercise(name)}>{name}</Quiet>)}
          </VStack>
          {search.trim() && !exercises.data?.some(name => name.toLowerCase() === search.trim().toLowerCase()) && <Action mt='3' width='100%' isLoading={createExercise.isPending} onClick={() => createExercise.mutate()}>Create “{search.trim()}”</Action>}
          {createExercise.isError && <ErrorNotice error={createExercise.error} />}
        </ModalBody>
      </ModalContent>
    </Modal>
  </Page>;
};
