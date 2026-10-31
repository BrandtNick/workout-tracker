import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Box, Flex, Heading, HStack, IconButton, Spinner, Text, Tooltip, VStack} from '@chakra-ui/react';
import {ArrowLeft, Edit2, Play, Plus, Trash2} from 'react-feather';
import {activityNames, durationLabel, navigate, request, Workout, WorkoutTemplate} from './api';
import {Action, ErrorNotice, Page, Quiet, SectionTitle} from './ui';
import {tones} from './palette';
import {useFeedback} from './feedback';

export const TemplateList = ({compact = false}: {compact?: boolean}) => {
  const query = useQuery({queryKey: ['templates'], queryFn: () => request<WorkoutTemplate[]>('/templates')});
  const queryClient = useQueryClient();
  const toast = useFeedback();
  const start = useMutation({mutationFn: (id: string) => request<Workout>(`/templates/${id}/start`, 'POST'), onSuccess: workout => {
    queryClient.invalidateQueries({queryKey: ['workouts']});
    queryClient.setQueryData(['workout', workout._id], workout);
    navigate(`/workouts/${workout._id}/edit`);
  }});
  const remove = useMutation({mutationFn: (id: string) => request(`/templates/${id}`, 'DELETE'), onSuccess: () => {
    queryClient.invalidateQueries({queryKey: ['templates']});
    toast({title: 'Template deleted. Your workouts are unchanged.', status: 'info'});
  }});
  if (query.isLoading) return <Spinner my='5' />;
  if (query.isError) return <Box><ErrorNotice error={query.error} /><Quiet onClick={() => query.refetch()}>Try again</Quiet></Box>;
  if (!query.data?.length) return compact ? null : <Box py='8'>
    <SectionTitle>Your routines, ready to repeat</SectionTitle>
    <Text color={tones.muted} mt='3'>Build a template from scratch, or open a past workout and choose “Save as template”. Exercises and targets carry over into a fresh session.</Text>
    <Text color={tones.muted} mt='3' fontSize='sm'>Templates never count toward your streak. Only completed workouts do.</Text>
  </Box>;
  return <Box mt={compact ? 8 : 6}>
    {compact && <Flex justify='space-between' align='center' mb='2'>
      <SectionTitle>Your templates</SectionTitle><Quiet size='sm' onClick={() => navigate('/templates')}>Manage</Quiet>
    </Flex>}
    {(start.isError || remove.isError) && <ErrorNotice error={start.error || remove.error} />}
    <VStack align='stretch' spacing='0'>
      {query.data.map(template => <Box key={template._id} py='5' borderBottom='1px solid' borderColor={tones.border}>
        <Flex align='center' gap='4'>
          <Box flex='1' minWidth='0'>
            <Text fontWeight='semibold' fontSize='lg' overflowWrap='anywhere'>{template.name}</Text>
            <Text color={tones.muted} fontSize='sm' mt='1'>
              {template.plan.type === 'strength'
                ? `Strength · ${template.plan.exercises.length} exercises · ${template.plan.exercises.reduce((sum, e) => sum + e.sets.length, 0)} planned sets`
                : `${activityNames[template.plan.activity]}${template.plan.durationSeconds ? ` · ${durationLabel(template.plan.durationSeconds)} target` : ''}${template.plan.distanceKm ? ` · ${template.plan.distanceKm} km target` : ''}`}
            </Text>
          </Box>
          <Action size='sm' leftIcon={<Play size={14} />} aria-label={`Start ${template.name}`}
            isDisabled={start.isPending} isLoading={start.isPending && start.variables === template._id} onClick={() => start.mutate(template._id)}>Start</Action>
        </Flex>
        {!compact && <>
          <Text color={tones.date} fontSize='sm' mt='3' noOfLines={2}>
            {template.plan.type === 'strength' ? template.plan.exercises.map(e => e.name).join(' · ') : template.plan.notes}
          </Text>
          <HStack mt='2' spacing='2'>
            <Quiet size='sm' leftIcon={<Edit2 size={14} />} aria-label={`Edit ${template.name}`} onClick={() => navigate(`/templates/${template._id}/edit`)}>Edit routine</Quiet>
            <Tooltip label='Delete template'>
              <IconButton aria-label={`Delete ${template.name}`} icon={<Trash2 size={15} />} variant='ghost' size='sm'
                minHeight='44px' minWidth='44px' color={tones.muted} isLoading={remove.isPending && remove.variables === template._id}
                onClick={() => {if (window.confirm(`Delete “${template.name}”? Your completed workouts and existing drafts will remain.`)) remove.mutate(template._id);}} />
            </Tooltip>
          </HStack>
        </>}
      </Box>)}
    </VStack>
  </Box>;
};

export const Templates = () => <Page narrow>
  <Quiet px='0' leftIcon={<ArrowLeft size={18} />} onClick={() => navigate('/workouts')}>Workouts</Quiet>
  <Heading size='xl' mt='4'>Your templates</Heading>
  <Text color={tones.muted} mt='3'>Reusable routines. Start fresh every time.</Text>
  <Action mt='6' leftIcon={<Plus size={17} />} onClick={() => navigate('/templates/new')}>Create template</Action>
  <TemplateList />
</Page>;
