import React from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Badge, Box, Flex, Heading, HStack, Select, SimpleGrid, Spinner, Text, VStack} from '@chakra-ui/react';
import {Activity as ActivityIcon, ArrowLeft, Bookmark, ChevronRight, Copy, Edit2, Plus, Trash2} from 'react-feather';
import {activityNames, durationLabel, navigate, Profile, request, Streak, Workout, WorkoutPage} from './api';
import {Action, ErrorNotice, Page, Quiet, SectionTitle} from './ui';
import {tones} from './palette';
import {useFeedback} from './feedback';
import {StreakSummary} from './streak';
import {TemplateList} from './templates';

const workoutSummary = (workout: Workout) => workout.type === 'cardio'
  ? `${activityNames[workout.activity]} · ${durationLabel(workout.durationSeconds)}${workout.distanceKm ? ` · ${workout.distanceKm.toFixed(1)} km` : ''}`
  : workout.exercises.length ? `${workout.exercises.length} exercises · ${workout.exercises.reduce((total, e) => total + e.sets.filter(s => s.completed).length, 0)} completed sets`
    : 'Historical session · see original notes';

export const Workouts = ({user}: {user: Profile}) => {
  const [filter, setFilter] = React.useState('');
  const [offset, setOffset] = React.useState(0);
  const workouts = useQuery({queryKey: ['workouts', filter, offset], queryFn: () => request<WorkoutPage>(`/workouts?limit=20&offset=${offset}${filter ? `&${filter}` : ''}`)});
  const streak = useQuery({queryKey: ['streak'], queryFn: () => request<Streak>('/streak'), refetchInterval: 60000});
  return (
    <Page>
      <Flex justify='space-between' align='flex-start' gap='4'>
        <Box><Heading size='xl'>Your training</Heading>
          <Text color={tones.date} mt='2'>{new Intl.DateTimeFormat('en-GB', {timeZone: user.timezone, weekday: 'long', day: 'numeric', month: 'long'}).format(new Date())}</Text>
        </Box>
        <Quiet onClick={() => navigate('/settings')} fontSize='sm'>Settings</Quiet>
      </Flex>
      {streak.isLoading ? <Spinner my='8' /> : streak.isError ? <ErrorNotice error={streak.error} /> : streak.data && <StreakSummary streak={streak.data} />}
      {!user.streakAnchor && <Text color={tones.muted} fontSize='sm' mb='4'>Already have a streak? <Box as='button' color={tones.date} textDecoration='underline' onClick={() => navigate('/settings')}>Bring it with you</Box>.</Text>}
      <Flex gap='3' flexWrap='wrap' align='center'>
        <Action leftIcon={<Plus size={18} />} onClick={() => navigate('/workouts/new')} flex={{base: '1', md: 'none'}} minWidth='190px'>Start workout</Action>
        <Quiet leftIcon={<Bookmark size={16} />} onClick={() => navigate('/templates')}>Templates</Quiet>
      </Flex>
      <Box mt='9' borderTop='1px solid' borderColor={tones.border} pt='6'>
        <Flex justify='space-between' gap='3' align='center' mb='3'>
          <SectionTitle>Recent workouts</SectionTitle>
          <Select aria-label='Filter workouts' size='sm' width='150px' borderRadius='4px' borderColor={tones.border}
            value={filter} onChange={event => {setFilter(event.target.value); setOffset(0);}}>
            <option value=''>All sessions</option><option value='type=strength'>Strength</option><option value='type=cardio'>Cardio</option><option value='status=draft'>Drafts</option>
          </Select>
        </Flex>
        {workouts.isLoading ? <Spinner my='6' /> : workouts.isError ? <ErrorNotice error={workouts.error} /> : (
          <>
            {workouts.data?.items.length === 0 && <Text color={tones.muted} py='8'>No workouts here yet. Start a session to begin your training history.</Text>}
            {workouts.data?.items.map(workout => (
              <Box key={workout._id} as='button' textAlign='left' width='100%' py='5' borderBottom='1px solid'
                borderColor={tones.border} onClick={() => navigate(`/workouts/${workout._id}`)}
                _hover={{bg: 'rgba(90,158,208,0.05)'}} _focusVisible={{outline: `2px solid ${tones.blue}`}}>
                <Flex align='center' gap='4'>
                  <Box color={tones.date}><ActivityIcon size={23} /></Box>
                  <Box flex='1' minWidth='0'>
                    <HStack flexWrap='wrap'><Text fontWeight='semibold' fontSize='lg'>{workout.title}</Text>
                      {workout.status === 'draft' && <Badge bg='whiteAlpha.100' color={tones.label}>Draft</Badge>}
                    </HStack>
                    <Text color={tones.date} fontSize='sm' mt='1'>{new Intl.DateTimeFormat('en-GB', {timeZone: user.timezone, day: 'numeric', month: 'short', year: 'numeric'}).format(new Date(workout.startedAt))}</Text>
                    <Text color={tones.muted} fontSize='sm' mt='1'>{workoutSummary(workout)}</Text>
                  </Box>
                  <ChevronRight size={18} color={tones.muted} />
                </Flex>
              </Box>
            ))}
            {(workouts.data?.total || 0) > 20 && <Flex justify='space-between' mt='5' align='center'>
              <Quiet isDisabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</Quiet>
              <Text fontSize='sm' color={tones.muted}>{offset + 1}–{Math.min(offset + 20, workouts.data?.total || 0)} of {workouts.data?.total}</Text>
              <Quiet isDisabled={offset + 20 >= (workouts.data?.total || 0)} onClick={() => setOffset(offset + 20)}>Next</Quiet>
            </Flex>}
          </>
        )}
      </Box>
    </Page>
  );
};

export const WorkoutChooser = ({forTemplate = false}: {forTemplate?: boolean}) => (
  <Page narrow>
    <Quiet leftIcon={<ArrowLeft size={18} />} onClick={() => navigate(forTemplate ? '/templates' : '/workouts')} px='0'>Back</Quiet>
    <Heading size='xl' mt='4'>{forTemplate ? 'Create template' : 'Start workout'}</Heading>
    <Text color={tones.muted} mt='3'>{forTemplate ? 'Choose the kind of routine you want to build.' : 'Choose a routine, or start a fresh session.'}</Text>
    {!forTemplate && <TemplateList compact />}
    <VStack align='stretch' spacing='0' mt='8'>
      {[{title: 'Strength', copy: 'Exercises, sets, reps and weights', path: `${forTemplate ? '/templates' : '/workouts'}/new/strength`},
        {title: 'Cardio', copy: 'Walking, running, bike or conditioning', path: `${forTemplate ? '/templates' : '/workouts'}/new/cardio`}].map(item => (
        <Flex key={item.title} as='button' textAlign='left' justify='space-between' align='center' py='8'
          borderTop='1px solid' borderColor={tones.border} onClick={() => navigate(item.path)}
          _hover={{bg: 'rgba(90,158,208,0.05)'}} _focusVisible={{outline: `2px solid ${tones.blue}`}}>
          <Box><Heading size='lg' color={tones.heading}>{item.title}</Heading><Text color={tones.muted} mt='2'>{item.copy}</Text></Box>
          <ChevronRight color={tones.blue} />
        </Flex>
      ))}
    </VStack>
    <Text color={tones.muted} fontSize='sm' mt='6'>{forTemplate ? 'A template is a plan. It does not add a workout or change your streak.' : 'Two sessions on the same day still count as one streak day.'}</Text>
  </Page>
);

export const WorkoutDetails = ({id, user}: {id: string; user: Profile}) => {
  const query = useQuery({queryKey: ['workout', id], queryFn: () => request<Workout>(`/workouts/${id}`)});
  const queryClient = useQueryClient();
  const toast = useFeedback();
  const deletion = useMutation({mutationFn: () => request(`/workouts/${id}`, 'DELETE'), onSuccess: () => {
    queryClient.invalidateQueries(); navigate('/workouts'); toast({title: 'Workout deleted', status: 'info'});
  }});
  const duplicate = useMutation({mutationFn: () => {
    const workout = query.data!;
    return request<Workout>('/workouts', 'POST', {...workout, status: 'draft', startedAt: new Date().toISOString(),
      ...(workout.type === 'strength' ? {exercises: workout.exercises.map(e => ({...e, sets: e.sets.map(s => ({...s, completed: false}))}))} : {}),
    });
  }, onSuccess: workout => {queryClient.invalidateQueries({queryKey: ['workouts']}); navigate(`/workouts/${workout._id}/edit`);}});
  if (query.isLoading) return <Page><Spinner /></Page>;
  if (query.isError || !query.data) return <Page><ErrorNotice error={query.error} /><Quiet onClick={() => navigate('/workouts')}>Back to workouts</Quiet></Page>;
  const workout = query.data;
  return <Page narrow>
    <Quiet leftIcon={<ArrowLeft size={18} />} onClick={() => navigate('/workouts')} px='0'>Workouts</Quiet>
    <Heading size='xl' mt='5'>{workout.title}</Heading>
    <Text color={tones.date} mt='2'>{new Intl.DateTimeFormat('en-GB', {timeZone: user.timezone, dateStyle: 'long', ...(workout.import?.dateOnly ? {} : {timeStyle: 'short' as const})}).format(new Date(workout.startedAt))}{workout.import?.dateOnly ? ' · Time not recorded' : ''}</Text>
    {workout.import && <Text color={tones.muted} mt='2' fontSize='sm'>Discord · original Day {workout.import.dayNumber}. Unspecified values remain unrecorded.</Text>}
    <Text color={tones.muted} mt='2'>{workout.status === 'draft' ? 'Draft · does not count toward your streak' : 'Completed'} · {workoutSummary(workout)}</Text>
    <HStack mt='6' spacing='0' gap='3' flexWrap='wrap'>
      <Action leftIcon={<Edit2 size={16} />} onClick={() => navigate(`/workouts/${id}/edit`)}>{workout.status === 'draft' ? 'Continue workout' : 'Edit workout'}</Action>
      <Quiet leftIcon={<Copy size={16} />} onClick={() => duplicate.mutate()} isLoading={duplicate.isPending}>Repeat</Quiet>
      <Quiet leftIcon={<Bookmark size={16} />} onClick={() => navigate(`/templates/from/${id}`)}>Save as template</Quiet>
    </HStack>
    {workout.type === 'strength' ? workout.exercises.map((exercise, index) => <Box key={index} mt='8' pt='5' borderTop='1px solid' borderColor={tones.border}>
      <SectionTitle>{exercise.name}</SectionTitle>
      {exercise.sets.map((set, setIndex) => <Flex key={setIndex} justify='space-between' py='3' color={set.completed ? 'gray.100' : tones.muted}>
        <Text>Set {setIndex + 1}</Text><Text>{set.weight === null ? 'Load not recorded' : <>{set.weight} <Box as='span' color={tones.muted}>kg</Box></>} × {set.reps} reps {set.completed ? '✓' : '· skipped'}</Text>
      </Flex>)}
      {exercise.notes && <Text color={tones.muted} mt='2'>{exercise.notes}</Text>}
    </Box>) : <SimpleGrid columns={2} gap='5' my='8'>
      <Box><Text color={tones.label}>Duration</Text><Heading size='lg' mt='2'>{durationLabel(workout.durationSeconds)}</Heading></Box>
      <Box><Text color={tones.label}>Distance</Text><Heading size='lg' mt='2'>{workout.distanceKm ? `${workout.distanceKm} km` : '—'}</Heading></Box>
    </SimpleGrid>}
    {workout.type === 'cardio' && workout.drills?.map((drill, index) => <Box key={index} mt='5'>
      <SectionTitle>{drill.name}</SectionTitle>
      <Text color={tones.muted} mt='2'>{drill.sets.map(set => `${set.reps} reps${set.weight === null ? '' : ` · ${set.weight} kg`}`).join(' / ') || drill.notes}</Text>
    </Box>)}
    {workout.notes && <Box mt='7'><SectionTitle>Notes</SectionTitle><Text color={tones.label} mt='3' whiteSpace='pre-wrap'>{workout.notes}</Text></Box>}
    {(deletion.isError || duplicate.isError) && <ErrorNotice error={deletion.error || duplicate.error} />}
    <Quiet mt='10' leftIcon={<Trash2 size={16} />} isLoading={deletion.isPending} onClick={() => {
      if (window.confirm('Delete this workout? Your streak and progress will be recalculated.')) deletion.mutate();
    }}>Delete workout</Quiet>
  </Page>;
};
